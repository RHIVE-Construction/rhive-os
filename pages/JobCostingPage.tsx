import React, { useState, useEffect, useMemo } from 'react';
import PageContainer from '../components/PageContainer';
import Button from '../components/Button';
import { cn, formatCurrency } from '../lib/utils';
import {
    JobCostingSheet,
    CostLineItem,
    CostCategory,
    PoDeliveryStatus,
    COST_CATEGORIES,
    PO_DELIVERY_STATUSES,
    calculateJobMetrics,
    loadCachedJobSheets,
    subscribeToJobCostingSheets,
    saveJobCostingSheet,
    deleteJobCostingSheet,
} from '../lib/jobCostingService';
import { accountService, projectService } from '../lib/firebaseService';
import { PROJECT_STAGES_ORDER } from '../types';
import {
    CurrencyDollarIcon,
    PlusIcon,
    TrashIcon,
    TruckIcon,
    XIcon,
    CalculatorIcon,
    ArrowRightIcon,
} from '../components/icons';

const DELIVERY_BADGE_STYLES: Record<PoDeliveryStatus, string> = {
    'Not Ordered': 'bg-gray-800 text-gray-300 border-gray-700',
    Ordered: 'bg-blue-500/15 text-blue-300 border-blue-500/40',
    Scheduled: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    Delivered: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    Backordered: 'bg-red-500/15 text-red-300 border-red-500/40',
};

const CATEGORY_ACCENT: Record<CostCategory, string> = {
    Materials: 'text-sky-400 bg-sky-500/10 border-sky-500/30',
    'Subcontractor Labor': 'text-purple-400 bg-purple-500/10 border-purple-500/30',
    'Permits & Dumpster': 'text-amber-400 bg-amber-500/10 border-amber-500/30',
    'Sales Commission': 'text-[#ec028b] bg-[#ec028b]/10 border-[#ec028b]/30',
    'Overhead & Misc': 'text-gray-300 bg-gray-800 border-gray-700',
};

const JobCostingPage: React.FC = () => {
    const [sheets, setSheets] = useState<JobCostingSheet[]>(() => loadCachedJobSheets());
    const [selectedId, setSelectedId] = useState<string>(() => loadCachedJobSheets()[0]?.id || '');
    const [activeView, setActiveView] = useState<'worksheet' | 'po_tracker'>('worksheet');
    const [searchQuery, setSearchQuery] = useState('');
    const [saving, setSaving] = useState(false);
    const [saveToast, setSaveToast] = useState<string | null>(null);

    // Live CRM accounts/projects for quick-import in New Job Worksheet modal
    const [crmAccounts, setCrmAccounts] = useState<any[]>([]);
    const [crmProjects, setCrmProjects] = useState<any[]>([]);

    // New Job Worksheet modal
    const [showNewJobModal, setShowNewJobModal] = useState(false);
    const [newJobForm, setNewJobForm] = useState({
        jobNumber: `RC-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`,
        jobName: '',
        clientName: '',
        propertyAddress: '',
        stage: PROJECT_STAGES_ORDER[2] as string,
        jobType: 'Residential' as 'Residential' | 'Commercial',
        contractPrice: '22000',
        supplementsApproved: '0',
        collectedAmount: '0',
        targetMarginPct: '35',
    });

    // Add Cost Line Item modal
    const [showAddCostModal, setShowAddCostModal] = useState(false);
    const [newLineItem, setNewLineItem] = useState({
        category: 'Materials' as CostCategory,
        description: '',
        vendor: '',
        estimatedCost: '',
        actualCost: '',
        paid: false,
        poNumber: '',
        deliveryStatus: 'Ordered' as PoDeliveryStatus,
        deliveryDate: '',
    });

    useEffect(() => {
        const unsubSheets = subscribeToJobCostingSheets((data) => {
            setSheets(data);
            setSelectedId((prev) => (prev && data.some((s) => s.id === prev) ? prev : data[0]?.id || ''));
        });
        const unsubAccounts = accountService.subscribe((data) => setCrmAccounts(data || []));
        const unsubProjects = projectService.subscribe((data) => setCrmProjects(data || []));
        return () => {
            unsubSheets();
            unsubAccounts();
            unsubProjects();
        };
    }, []);

    const showToast = (msg: string) => {
        setSaveToast(msg);
        setTimeout(() => setSaveToast(null), 2800);
    };

    const filteredSheets = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return sheets;
        return sheets.filter(
            (s) =>
                s.jobName.toLowerCase().includes(q) ||
                s.clientName.toLowerCase().includes(q) ||
                s.jobNumber.toLowerCase().includes(q) ||
                s.propertyAddress.toLowerCase().includes(q)
        );
    }, [sheets, searchQuery]);

    const selectedSheet = useMemo(
        () => sheets.find((s) => s.id === selectedId) || sheets[0] || null,
        [sheets, selectedId]
    );

    const selectedMetrics = useMemo(
        () => (selectedSheet ? calculateJobMetrics(selectedSheet) : null),
        [selectedSheet]
    );

    // Portfolio KPIs across all worksheets
    const portfolioSummary = useMemo(() => {
        let totalRevenue = 0;
        let totalActualCost = 0;
        let totalGrossProfit = 0;
        let totalBalanceDue = 0;
        let openPOs = 0;

        for (const s of sheets) {
            const m = calculateJobMetrics(s);
            totalRevenue += m.totalRevenue;
            totalActualCost += m.totalActualCost;
            totalGrossProfit += m.grossProfit;
            totalBalanceDue += m.balanceDue;
            openPOs += (s.lineItems || []).filter(
                (li) => li.category === 'Materials' && li.deliveryStatus && li.deliveryStatus !== 'Delivered'
            ).length;
        }

        const avgMargin = totalRevenue > 0 ? (totalGrossProfit / totalRevenue) * 100 : 0;
        return { totalRevenue, totalActualCost, totalGrossProfit, avgMargin, totalBalanceDue, openPOs };
    }, [sheets]);

    const persistSheet = async (updated: JobCostingSheet, toastMsg?: string) => {
        setSaving(true);
        setSheets((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        const res = await saveJobCostingSheet(updated);
        setSaving(false);
        if (res.success && toastMsg) {
            showToast(toastMsg);
        }
    };

    const handleUpdateHeaderNumber = (
        field: 'contractPrice' | 'supplementsApproved' | 'collectedAmount' | 'targetMarginPct',
        rawVal: string
    ) => {
        if (!selectedSheet) return;
        const parsed = parseFloat(rawVal);
        const updated: JobCostingSheet = {
            ...selectedSheet,
            [field]: isNaN(parsed) ? 0 : parsed,
        };
        persistSheet(updated);
    };

    const handleUpdateLineItem = (itemId: string, patch: Partial<CostLineItem>) => {
        if (!selectedSheet) return;
        const updated: JobCostingSheet = {
            ...selectedSheet,
            lineItems: selectedSheet.lineItems.map((li) => (li.id === itemId ? { ...li, ...patch } : li)),
        };
        persistSheet(updated);
    };

    const handleDeleteLineItem = (itemId: string) => {
        if (!selectedSheet) return;
        const updated: JobCostingSheet = {
            ...selectedSheet,
            lineItems: selectedSheet.lineItems.filter((li) => li.id !== itemId),
        };
        persistSheet(updated, 'Cost line item removed');
    };

    const handleAddLineItem = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedSheet || !newLineItem.description.trim()) return;

        const est = parseFloat(newLineItem.estimatedCost) || 0;
        const act = newLineItem.actualCost.trim() === '' ? est : parseFloat(newLineItem.actualCost) || 0;

        const created: CostLineItem = {
            id: `li-${Date.now()}`,
            category: newLineItem.category,
            description: newLineItem.description.trim(),
            vendor: newLineItem.vendor.trim() || 'TBD Vendor',
            estimatedCost: est,
            actualCost: act,
            paid: newLineItem.paid,
            ...(newLineItem.category === 'Materials'
                ? {
                      poNumber: newLineItem.poNumber.trim() || undefined,
                      deliveryStatus: newLineItem.deliveryStatus,
                      deliveryDate: newLineItem.deliveryDate || undefined,
                  }
                : {}),
        };

        const updated: JobCostingSheet = {
            ...selectedSheet,
            lineItems: [...selectedSheet.lineItems, created],
        };
        await persistSheet(updated, 'Cost item added to worksheet');
        setShowAddCostModal(false);
        setNewLineItem({
            category: 'Materials',
            description: '',
            vendor: '',
            estimatedCost: '',
            actualCost: '',
            paid: false,
            poNumber: '',
            deliveryStatus: 'Ordered',
            deliveryDate: '',
        });
    };

    const handleCreateJobWorksheet = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newJobForm.jobName.trim() || !newJobForm.clientName.trim()) return;

        const now = new Date().toISOString();
        const created: JobCostingSheet = {
            id: `jc-${Date.now()}`,
            jobNumber: newJobForm.jobNumber.trim() || `RC-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`,
            jobName: newJobForm.jobName.trim(),
            clientName: newJobForm.clientName.trim(),
            propertyAddress: newJobForm.propertyAddress.trim() || 'Salt Lake City, UT',
            stage: newJobForm.stage,
            jobType: newJobForm.jobType,
            contractPrice: parseFloat(newJobForm.contractPrice) || 0,
            supplementsApproved: parseFloat(newJobForm.supplementsApproved) || 0,
            collectedAmount: parseFloat(newJobForm.collectedAmount) || 0,
            targetMarginPct: parseFloat(newJobForm.targetMarginPct) || 35,
            lineItems: [],
            createdAt: now,
            updatedAt: now,
        };

        setSaving(true);
        const res = await saveJobCostingSheet(created);
        setSaving(false);
        if (res.success) {
            setSheets((prev) => [created, ...prev]);
            setSelectedId(created.id);
            setShowNewJobModal(false);
            showToast(`Created worksheet ${created.jobNumber}`);
            setNewJobForm({
                jobNumber: `RC-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`,
                jobName: '',
                clientName: '',
                propertyAddress: '',
                stage: PROJECT_STAGES_ORDER[2],
                jobType: 'Residential',
                contractPrice: '22000',
                supplementsApproved: '0',
                collectedAmount: '0',
                targetMarginPct: '35',
            });
        }
    };

    const handleDeleteSheet = async (sheet: JobCostingSheet) => {
        if (!window.confirm(`Delete job costing worksheet "${sheet.jobName}"?`)) return;
        await deleteJobCostingSheet(sheet.id);
        setSheets((prev) => {
            const next = prev.filter((s) => s.id !== sheet.id);
            if (selectedId === sheet.id) setSelectedId(next[0]?.id || '');
            return next;
        });
        showToast('Worksheet deleted');
    };

    const handleExportCsv = () => {
        if (!selectedSheet || !selectedMetrics) return;
        const rows = [
            ['Job Number', selectedSheet.jobNumber],
            ['Job Name', selectedSheet.jobName],
            ['Client', selectedSheet.clientName],
            ['Address', selectedSheet.propertyAddress],
            ['Contract Price', String(selectedSheet.contractPrice)],
            ['Approved Supplements', String(selectedSheet.supplementsApproved)],
            ['Total Revenue', String(selectedMetrics.totalRevenue)],
            ['Total Actual Cost', String(selectedMetrics.totalActualCost)],
            ['Gross Profit', String(selectedMetrics.grossProfit)],
            ['Gross Margin %', `${selectedMetrics.grossMarginPct.toFixed(1)}%`],
            [],
            ['Category', 'Description', 'Vendor', 'PO #', 'Delivery Status', 'Estimated', 'Actual', 'Paid'],
            ...selectedSheet.lineItems.map((li) => [
                li.category,
                li.description,
                li.vendor,
                li.poNumber || '',
                li.deliveryStatus || '',
                String(li.estimatedCost),
                String(li.actualCost),
                li.paid ? 'Yes' : 'No',
            ]),
        ];
        const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${selectedSheet.jobNumber}_Job_Costing_PnL.csv`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('Exported CSV for accounting');
    };

    // Flatten all material PO items across all jobs for the Material PO & Delivery Tracker tab
    const allMaterialPOs = useMemo(() => {
        const list: Array<{ sheet: JobCostingSheet; item: CostLineItem }> = [];
        for (const s of sheets) {
            for (const item of s.lineItems || []) {
                if (item.category === 'Materials') {
                    list.push({ sheet: s, item });
                }
            }
        }
        return list;
    }, [sheets]);

    return (
        <PageContainer
            title="Job Costing & Live Profit Margin"
            description="Per-job P&L worksheets, estimated vs. actual cost tracking, and material PO delivery status."
        >
            {/* Top Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                <div className="flex items-center gap-2 bg-black/70 border border-gray-800 p-1 rounded-lg">
                    <button
                        onClick={() => setActiveView('worksheet')}
                        className={cn(
                            'px-4 py-2 rounded-md text-xs font-bold uppercase tracking-wider transition-all',
                            activeView === 'worksheet'
                                ? 'bg-[#ec028b] text-white shadow-[0_0_12px_rgba(236,2,139,0.4)]'
                                : 'text-gray-400 hover:text-white'
                        )}
                    >
                        Job Costing Worksheets ({sheets.length})
                    </button>
                    <button
                        onClick={() => setActiveView('po_tracker')}
                        className={cn(
                            'px-4 py-2 rounded-md text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2',
                            activeView === 'po_tracker'
                                ? 'bg-[#ec028b] text-white shadow-[0_0_12px_rgba(236,2,139,0.4)]'
                                : 'text-gray-400 hover:text-white'
                        )}
                    >
                        <TruckIcon className="w-4 h-4" />
                        Material PO Tracker ({allMaterialPOs.length})
                    </button>
                </div>

                <div className="flex items-center gap-3">
                    {saveToast && (
                        <span className="text-xs font-mono px-3 py-1.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300">
                            {saveToast}
                        </span>
                    )}
                    {saving && (
                        <span className="text-xs font-mono text-gray-400 animate-pulse">Syncing…</span>
                    )}
                    <Button onClick={() => setShowNewJobModal(true)} className="flex items-center gap-2">
                        <PlusIcon className="w-4 h-4" />
                        New Job Worksheet
                    </Button>
                </div>
            </div>

            {/* Portfolio KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
                <div className="bg-black/70 border border-gray-800 rounded-xl p-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Tracked Revenue</p>
                    <p className="text-2xl font-black text-white font-mono mt-1">
                        {formatCurrency(portfolioSummary.totalRevenue)}
                    </p>
                </div>
                <div className="bg-black/70 border border-gray-800 rounded-xl p-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Actual Costs</p>
                    <p className="text-2xl font-black text-amber-300 font-mono mt-1">
                        {formatCurrency(portfolioSummary.totalActualCost)}
                    </p>
                </div>
                <div className="bg-black/70 border border-[#ec028b]/40 rounded-xl p-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-[#ec028b]">Portfolio Gross Profit</p>
                    <p className="text-2xl font-black text-emerald-400 font-mono mt-1">
                        {formatCurrency(portfolioSummary.totalGrossProfit)}
                    </p>
                </div>
                <div className="bg-black/70 border border-gray-800 rounded-xl p-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Avg Gross Margin</p>
                    <p
                        className={cn(
                            'text-2xl font-black font-mono mt-1',
                            portfolioSummary.avgMargin >= 30
                                ? 'text-emerald-400'
                                : portfolioSummary.avgMargin >= 20
                                ? 'text-amber-400'
                                : 'text-red-400'
                        )}
                    >
                        {portfolioSummary.avgMargin.toFixed(1)}%
                    </p>
                </div>
                <div className="bg-black/70 border border-gray-800 rounded-xl p-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Balance Due / Open POs</p>
                    <p className="text-xl font-black text-white font-mono mt-1">
                        {formatCurrency(portfolioSummary.totalBalanceDue)}
                    </p>
                    <p className="text-[11px] text-sky-400 font-mono mt-0.5">
                        {portfolioSummary.openPOs} open material PO{portfolioSummary.openPOs === 1 ? '' : 's'}
                    </p>
                </div>
            </div>

            {activeView === 'worksheet' ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Left Column: Job Selector List */}
                    <div className="lg:col-span-4 space-y-3">
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Filter jobs, clients, or RC#..."
                            className="w-full px-3.5 py-2.5 bg-black/80 border border-gray-800 rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#ec028b]"
                        />
                        <div className="space-y-2.5 max-h-[700px] overflow-y-auto pr-1">
                            {filteredSheets.map((sheet) => {
                                const m = calculateJobMetrics(sheet);
                                const isSelected = selectedSheet?.id === sheet.id;
                                return (
                                    <button
                                        key={sheet.id}
                                        onClick={() => setSelectedId(sheet.id)}
                                        className={cn(
                                            'w-full text-left p-4 rounded-xl border transition-all',
                                            isSelected
                                                ? 'bg-[#ec028b]/10 border-[#ec028b] shadow-[0_0_15px_rgba(236,2,139,0.2)]'
                                                : 'bg-black/60 border-gray-800 hover:border-gray-600'
                                        )}
                                    >
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <span className="text-[11px] font-mono text-[#ec028b] font-bold">
                                                {sheet.jobNumber}
                                            </span>
                                            <span
                                                className={cn(
                                                    'text-[10px] font-black uppercase px-2 py-0.5 rounded border font-mono',
                                                    m.health === 'healthy'
                                                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                                                        : m.health === 'watch'
                                                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                                                        : 'bg-red-500/15 text-red-300 border-red-500/40'
                                                )}
                                            >
                                                {m.grossMarginPct.toFixed(1)}% GP
                                            </span>
                                        </div>
                                        <p className="text-sm font-bold text-white truncate">{sheet.jobName}</p>
                                        <p className="text-xs text-gray-400 truncate mt-0.5">{sheet.clientName}</p>
                                        <div className="flex items-center justify-between mt-3 pt-2 border-t border-gray-800/80 text-xs font-mono">
                                            <span className="text-gray-400">Rev: {formatCurrency(m.totalRevenue)}</span>
                                            <span className="text-emerald-400 font-bold">
                                                Profit: {formatCurrency(m.grossProfit)}
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Right Column: Active Job Costing & Live P&L Worksheet */}
                    <div className="lg:col-span-8">
                        {selectedSheet && selectedMetrics ? (
                            <div className="bg-black/75 border border-gray-800 rounded-xl p-6 space-y-6">
                                {/* Header */}
                                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-800 pb-4">
                                    <div>
                                        <div className="flex items-center gap-2 mb-1">
                                            <span className="text-xs font-mono font-bold text-[#ec028b] bg-[#ec028b]/10 border border-[#ec028b]/30 px-2 py-0.5 rounded">
                                                {selectedSheet.jobNumber}
                                            </span>
                                            <span className="text-xs font-mono text-gray-300 bg-gray-900 border border-gray-700 px-2 py-0.5 rounded">
                                                {selectedSheet.jobType}
                                            </span>
                                            <span className="text-xs text-gray-400">{selectedSheet.stage}</span>
                                        </div>
                                        <h2 className="text-xl font-black text-white">{selectedSheet.jobName}</h2>
                                        <p className="text-xs text-gray-400 mt-0.5">
                                            {selectedSheet.clientName} • {selectedSheet.propertyAddress}
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Button variant="secondary" onClick={handleExportCsv} className="text-xs">
                                            Export CSV
                                        </Button>
                                        <button
                                            onClick={() => handleDeleteSheet(selectedSheet)}
                                            title="Delete Worksheet"
                                            className="p-2 rounded-lg border border-gray-800 text-gray-400 hover:text-red-400 hover:border-red-500/40 transition-colors"
                                        >
                                            <TrashIcon className="w-4 h-4" />
                                        </button>
                                    </div>
                                </div>

                                {/* Editable Revenue & Margin Inputs */}
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                    <div className="bg-gray-950 border border-gray-800 rounded-lg p-3">
                                        <label className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block mb-1">
                                            Contract Price ($)
                                        </label>
                                        <input
                                            type="number"
                                            value={selectedSheet.contractPrice}
                                            onChange={(e) => handleUpdateHeaderNumber('contractPrice', e.target.value)}
                                            className="w-full bg-black border border-gray-700 rounded px-2.5 py-1.5 text-sm font-mono font-bold text-white focus:outline-none focus:border-[#ec028b]"
                                        />
                                    </div>
                                    <div className="bg-gray-950 border border-gray-800 rounded-lg p-3">
                                        <label className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block mb-1">
                                            Supplements / COs ($)
                                        </label>
                                        <input
                                            type="number"
                                            value={selectedSheet.supplementsApproved}
                                            onChange={(e) => handleUpdateHeaderNumber('supplementsApproved', e.target.value)}
                                            className="w-full bg-black border border-gray-700 rounded px-2.5 py-1.5 text-sm font-mono font-bold text-sky-300 focus:outline-none focus:border-[#ec028b]"
                                        />
                                    </div>
                                    <div className="bg-gray-950 border border-gray-800 rounded-lg p-3">
                                        <label className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block mb-1">
                                            Collected to Date ($)
                                        </label>
                                        <input
                                            type="number"
                                            value={selectedSheet.collectedAmount}
                                            onChange={(e) => handleUpdateHeaderNumber('collectedAmount', e.target.value)}
                                            className="w-full bg-black border border-gray-700 rounded px-2.5 py-1.5 text-sm font-mono font-bold text-emerald-300 focus:outline-none focus:border-[#ec028b]"
                                        />
                                    </div>
                                    <div className="bg-gray-950 border border-gray-800 rounded-lg p-3">
                                        <label className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block mb-1">
                                            Target Margin (%)
                                        </label>
                                        <input
                                            type="number"
                                            value={selectedSheet.targetMarginPct}
                                            onChange={(e) => handleUpdateHeaderNumber('targetMarginPct', e.target.value)}
                                            className="w-full bg-black border border-gray-700 rounded px-2.5 py-1.5 text-sm font-mono font-bold text-[#e2ab49] focus:outline-none focus:border-[#ec028b]"
                                        />
                                    </div>
                                </div>

                                {/* Live Profit & Margin Gauge Banner */}
                                <div className="bg-gradient-to-r from-gray-950 via-black to-gray-950 border border-gray-800 rounded-xl p-4">
                                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-3">
                                        <div>
                                            <p className="text-[10px] uppercase tracking-widest text-gray-400">Total Revenue</p>
                                            <p className="text-lg font-black font-mono text-white">
                                                {formatCurrency(selectedMetrics.totalRevenue)}
                                            </p>
                                        </div>
                                        <div>
                                            <p className="text-[10px] uppercase tracking-widest text-gray-400">Actual Cost</p>
                                            <p className="text-lg font-black font-mono text-amber-300">
                                                {formatCurrency(selectedMetrics.totalActualCost)}
                                            </p>
                                            <p
                                                className={cn(
                                                    'text-[11px] font-mono',
                                                    selectedMetrics.costVariance > 0 ? 'text-red-400' : 'text-emerald-400'
                                                )}
                                            >
                                                {selectedMetrics.costVariance > 0 ? '+' : ''}
                                                {formatCurrency(selectedMetrics.costVariance)} vs est
                                            </p>
                                        </div>
                                        <div>
                                            <p className="text-[10px] uppercase tracking-widest text-gray-400">Gross Profit</p>
                                            <p
                                                className={cn(
                                                    'text-lg font-black font-mono',
                                                    selectedMetrics.grossProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
                                                )}
                                            >
                                                {formatCurrency(selectedMetrics.grossProfit)}
                                            </p>
                                            <p className="text-[11px] font-mono text-gray-400">
                                                Balance Due: {formatCurrency(selectedMetrics.balanceDue)}
                                            </p>
                                        </div>
                                        <div>
                                            <p className="text-[10px] uppercase tracking-widest text-gray-400">Live Gross Margin</p>
                                            <p
                                                className={cn(
                                                    'text-2xl font-black font-mono',
                                                    selectedMetrics.health === 'healthy'
                                                        ? 'text-emerald-400'
                                                        : selectedMetrics.health === 'watch'
                                                        ? 'text-amber-400'
                                                        : 'text-red-400'
                                                )}
                                            >
                                                {selectedMetrics.grossMarginPct.toFixed(1)}%
                                            </p>
                                        </div>
                                    </div>
                                    {/* Visual Margin Progress Bar */}
                                    <div className="w-full h-2.5 bg-gray-900 rounded-full overflow-hidden border border-gray-800">
                                        <div
                                            className={cn(
                                                'h-full transition-all duration-300',
                                                selectedMetrics.health === 'healthy'
                                                    ? 'bg-emerald-500'
                                                    : selectedMetrics.health === 'watch'
                                                    ? 'bg-amber-400'
                                                    : 'bg-red-500'
                                            )}
                                            style={{ width: `${Math.max(0, Math.min(100, selectedMetrics.grossMarginPct))}%` }}
                                        />
                                    </div>
                                    <div className="flex justify-between text-[10px] font-mono text-gray-500 mt-1.5">
                                        <span>Paid Out: {formatCurrency(selectedMetrics.paidOutTotal)}</span>
                                        <span>Unpaid Bills: {formatCurrency(selectedMetrics.unpaidBillsTotal)}</span>
                                        <span>Target: {selectedSheet.targetMarginPct}%</span>
                                    </div>
                                </div>

                                {/* Cost Line Items Table */}
                                <div>
                                    <div className="flex items-center justify-between mb-3">
                                        <h3 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                                            <CalculatorIcon className="w-4 h-4 text-[#ec028b]" />
                                            Job Cost Breakdown ({selectedSheet.lineItems.length} items)
                                        </h3>
                                        <Button onClick={() => setShowAddCostModal(true)} className="text-xs flex items-center gap-1.5">
                                            <PlusIcon className="w-3.5 h-3.5" />
                                            Add Cost Item
                                        </Button>
                                    </div>

                                    {selectedSheet.lineItems.length === 0 ? (
                                        <div className="border border-dashed border-gray-800 rounded-xl p-8 text-center text-gray-400 text-sm">
                                            No cost line items yet. Click <span className="text-white font-bold">Add Cost Item</span> to log Materials, Crew Labor, Permits, or Commission.
                                        </div>
                                    ) : (
                                        <div className="overflow-x-auto border border-gray-800 rounded-xl">
                                            <table className="w-full text-left text-xs">
                                                <thead className="bg-gray-950 text-gray-400 uppercase text-[10px] tracking-wider border-b border-gray-800">
                                                    <tr>
                                                        <th className="py-3 px-3">Category & Item</th>
                                                        <th className="py-3 px-3">Vendor / PO</th>
                                                        <th className="py-3 px-3 text-right">Estimated</th>
                                                        <th className="py-3 px-3 text-right">Actual</th>
                                                        <th className="py-3 px-3 text-center">Paid</th>
                                                        <th className="py-3 px-3 text-right">Action</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-gray-800/70">
                                                    {selectedSheet.lineItems.map((item) => (
                                                        <tr key={item.id} className="hover:bg-gray-900/40">
                                                            <td className="py-3 px-3">
                                                                <span
                                                                    className={cn(
                                                                        'inline-block text-[10px] font-bold px-2 py-0.5 rounded border mb-1',
                                                                        CATEGORY_ACCENT[item.category]
                                                                    )}
                                                                >
                                                                    {item.category}
                                                                </span>
                                                                <p className="text-white font-semibold">{item.description}</p>
                                                            </td>
                                                            <td className="py-3 px-3">
                                                                <p className="text-gray-200">{item.vendor}</p>
                                                                {item.category === 'Materials' && (
                                                                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                                                        {item.poNumber && (
                                                                            <span className="font-mono text-[10px] text-gray-400">
                                                                                {item.poNumber}
                                                                            </span>
                                                                        )}
                                                                        <select
                                                                            value={item.deliveryStatus || 'Not Ordered'}
                                                                            onChange={(e) =>
                                                                                handleUpdateLineItem(item.id, {
                                                                                    deliveryStatus: e.target.value as PoDeliveryStatus,
                                                                                })
                                                                            }
                                                                            className={cn(
                                                                                'text-[10px] font-bold px-1.5 py-0.5 rounded border bg-black focus:outline-none',
                                                                                DELIVERY_BADGE_STYLES[item.deliveryStatus || 'Not Ordered']
                                                                            )}
                                                                        >
                                                                            {PO_DELIVERY_STATUSES.map((st) => (
                                                                                <option key={st} value={st} className="bg-black text-white">
                                                                                    {st}
                                                                                </option>
                                                                            ))}
                                                                        </select>
                                                                    </div>
                                                                )}
                                                            </td>
                                                            <td className="py-3 px-3 text-right font-mono text-gray-400">
                                                                {formatCurrency(item.estimatedCost)}
                                                            </td>
                                                            <td className="py-3 px-3 text-right">
                                                                <input
                                                                    type="number"
                                                                    value={item.actualCost}
                                                                    onChange={(e) =>
                                                                        handleUpdateLineItem(item.id, {
                                                                            actualCost: parseFloat(e.target.value) || 0,
                                                                        })
                                                                    }
                                                                    className="w-24 text-right bg-black border border-gray-700 rounded px-2 py-1 font-mono font-bold text-white focus:outline-none focus:border-[#ec028b]"
                                                                />
                                                            </td>
                                                            <td className="py-3 px-3 text-center">
                                                                {/* Quantum Switch — NO CHECKBOXES */}
                                                                <button
                                                                    type="button"
                                                                    role="switch"
                                                                    aria-checked={item.paid}
                                                                    onClick={() => handleUpdateLineItem(item.id, { paid: !item.paid })}
                                                                    className={cn(
                                                                        'relative inline-flex h-5 w-10 items-center rounded-full transition-colors',
                                                                        item.paid ? 'bg-emerald-500' : 'bg-gray-700'
                                                                    )}
                                                                >
                                                                    <span
                                                                        className={cn(
                                                                            'inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform',
                                                                            item.paid ? 'translate-x-5' : 'translate-x-1'
                                                                        )}
                                                                    />
                                                                </button>
                                                            </td>
                                                            <td className="py-3 px-3 text-right">
                                                                <button
                                                                    onClick={() => handleDeleteLineItem(item.id)}
                                                                    className="text-gray-500 hover:text-red-400 p-1"
                                                                    title="Remove item"
                                                                >
                                                                    <TrashIcon className="w-4 h-4" />
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <div className="bg-black/70 border border-gray-800 rounded-xl p-12 text-center text-gray-400">
                                Select or create a job costing worksheet to view live P&L metrics.
                            </div>
                        )}
                    </div>
                </div>
            ) : (
                /* Material PO & Delivery Status Tracker View */
                <div className="bg-black/75 border border-gray-800 rounded-xl p-6">
                    <div className="flex items-center justify-between mb-4">
                        <div>
                            <h2 className="text-lg font-black text-white flex items-center gap-2">
                                <TruckIcon className="w-5 h-5 text-[#ec028b]" />
                                Material Purchase Orders & Delivery Board
                            </h2>
                            <p className="text-xs text-gray-400 mt-0.5">
                                Lightweight delivery tracker linked directly to your job costing sheets (ABC Supply, SRS Distribution, GAF).
                            </p>
                        </div>
                    </div>
                    <div className="overflow-x-auto border border-gray-800 rounded-xl">
                        <table className="w-full text-left text-xs">
                            <thead className="bg-gray-950 text-gray-400 uppercase text-[10px] tracking-wider border-b border-gray-800">
                                <tr>
                                    <th className="py-3 px-4">PO #</th>
                                    <th className="py-3 px-4">Job & Client</th>
                                    <th className="py-3 px-4">Material Order</th>
                                    <th className="py-3 px-4">Supplier</th>
                                    <th className="py-3 px-4">Delivery Date</th>
                                    <th className="py-3 px-4">Status</th>
                                    <th className="py-3 px-4 text-right">Amount</th>
                                    <th className="py-3 px-4 text-right">Open</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-800/70">
                                {allMaterialPOs.map(({ sheet, item }) => (
                                    <tr key={`${sheet.id}-${item.id}`} className="hover:bg-gray-900/40">
                                        <td className="py-3 px-4 font-mono font-bold text-[#ec028b]">
                                            {item.poNumber || 'No PO #'}
                                        </td>
                                        <td className="py-3 px-4">
                                            <p className="text-white font-semibold">{sheet.jobNumber}</p>
                                            <p className="text-gray-400 text-[11px]">{sheet.clientName}</p>
                                        </td>
                                        <td className="py-3 px-4 text-gray-200">{item.description}</td>
                                        <td className="py-3 px-4 text-gray-300">{item.vendor}</td>
                                        <td className="py-3 px-4 font-mono text-gray-300">
                                            {item.deliveryDate || 'Unscheduled'}
                                        </td>
                                        <td className="py-3 px-4">
                                            <span
                                                className={cn(
                                                    'text-[10px] font-bold px-2 py-0.5 rounded border',
                                                    DELIVERY_BADGE_STYLES[item.deliveryStatus || 'Not Ordered']
                                                )}
                                            >
                                                {item.deliveryStatus || 'Not Ordered'}
                                            </span>
                                        </td>
                                        <td className="py-3 px-4 text-right font-mono font-bold text-white">
                                            {formatCurrency(item.actualCost)}
                                        </td>
                                        <td className="py-3 px-4 text-right">
                                            <button
                                                onClick={() => {
                                                    setSelectedId(sheet.id);
                                                    setActiveView('worksheet');
                                                }}
                                                className="inline-flex items-center gap-1 text-[#ec028b] hover:underline font-bold"
                                            >
                                                Worksheet <ArrowRightIcon className="w-3 h-3" />
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Modal: Create New Job Worksheet */}
            {showNewJobModal && (
                <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-[#0a0a0f] border border-gray-800 rounded-2xl w-full max-w-xl p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                            <h3 className="text-lg font-black text-white flex items-center gap-2">
                                <CurrencyDollarIcon className="w-5 h-5 text-[#ec028b]" />
                                New Job Costing Worksheet
                            </h3>
                            <button onClick={() => setShowNewJobModal(false)} className="text-gray-400 hover:text-white">
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>

                        {/* Optional Quick-Fill from Live CRM Projects/Accounts */}
                        {(crmProjects.length > 0 || crmAccounts.length > 0) && (
                            <div>
                                <label className="text-[10px] font-bold uppercase tracking-wider text-[#ec028b] block mb-1">
                                    Quick-Fill from Live CRM Record (Optional)
                                </label>
                                <select
                                    defaultValue=""
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        if (!val) return;
                                        const proj = crmProjects.find((p) => p.id === val);
                                        if (proj) {
                                            setNewJobForm((prev) => ({
                                                ...prev,
                                                jobName: proj.name || prev.jobName,
                                                clientName: proj.parent_company || proj.client_name || proj.name || prev.clientName,
                                                propertyAddress: proj.property_address || proj.property?.address || prev.propertyAddress,
                                                contractPrice: String(proj.quote?.total || prev.contractPrice),
                                                stage: proj.current_stage || prev.stage,
                                            }));
                                            return;
                                        }
                                        const acc = crmAccounts.find((a) => a.id === val);
                                        if (acc) {
                                            setNewJobForm((prev) => ({
                                                ...prev,
                                                clientName: acc.name || prev.clientName,
                                                jobName: `${acc.name} — Roof Replacement`,
                                                propertyAddress: acc.billing_address || acc.address || prev.propertyAddress,
                                            }));
                                        }
                                    }}
                                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#ec028b]"
                                >
                                    <option value="">-- Select a live CRM Project or Account --</option>
                                    {crmProjects.slice(0, 25).map((p) => (
                                        <option key={p.id} value={p.id}>
                                            [Project] {p.name || 'Unnamed'} {p.quote?.total ? `(${formatCurrency(p.quote.total)})` : ''}
                                        </option>
                                    ))}
                                    {crmAccounts.slice(0, 25).map((a) => (
                                        <option key={a.id} value={a.id}>
                                            [Account] {a.name || 'Unnamed'}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        <form onSubmit={handleCreateJobWorksheet} className="space-y-3">
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Job Number</label>
                                    <input
                                        type="text"
                                        required
                                        value={newJobForm.jobNumber}
                                        onChange={(e) => setNewJobForm({ ...newJobForm, jobNumber: e.target.value })}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm font-mono text-white"
                                    />
                                </div>
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Job Type</label>
                                    <select
                                        value={newJobForm.jobType}
                                        onChange={(e) =>
                                            setNewJobForm({ ...newJobForm, jobType: e.target.value as 'Residential' | 'Commercial' })
                                        }
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm text-white"
                                    >
                                        <option value="Residential">Residential</option>
                                        <option value="Commercial">Commercial</option>
                                    </select>
                                </div>
                            </div>

                            <div>
                                <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Job / Project Name</label>
                                <input
                                    type="text"
                                    required
                                    placeholder="e.g. Smith Residence — OC Duration 28 SQ"
                                    value={newJobForm.jobName}
                                    onChange={(e) => setNewJobForm({ ...newJobForm, jobName: e.target.value })}
                                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm text-white"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Client Name</label>
                                    <input
                                        type="text"
                                        required
                                        placeholder="e.g. John Smith"
                                        value={newJobForm.clientName}
                                        onChange={(e) => setNewJobForm({ ...newJobForm, clientName: e.target.value })}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm text-white"
                                    />
                                </div>
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Property Address</label>
                                    <input
                                        type="text"
                                        placeholder="e.g. 123 Main St, Draper, UT"
                                        value={newJobForm.propertyAddress}
                                        onChange={(e) => setNewJobForm({ ...newJobForm, propertyAddress: e.target.value })}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm text-white"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-3 gap-3">
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Contract ($)</label>
                                    <input
                                        type="number"
                                        value={newJobForm.contractPrice}
                                        onChange={(e) => setNewJobForm({ ...newJobForm, contractPrice: e.target.value })}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm font-mono text-white"
                                    />
                                </div>
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Supplements ($)</label>
                                    <input
                                        type="number"
                                        value={newJobForm.supplementsApproved}
                                        onChange={(e) => setNewJobForm({ ...newJobForm, supplementsApproved: e.target.value })}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm font-mono text-white"
                                    />
                                </div>
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Target Margin %</label>
                                    <input
                                        type="number"
                                        value={newJobForm.targetMarginPct}
                                        onChange={(e) => setNewJobForm({ ...newJobForm, targetMarginPct: e.target.value })}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm font-mono text-white"
                                    />
                                </div>
                            </div>

                            <div className="flex justify-end gap-3 pt-3 border-t border-gray-800">
                                <Button type="button" variant="secondary" onClick={() => setShowNewJobModal(false)}>
                                    Cancel
                                </Button>
                                <Button type="submit">Save</Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Modal: Add Cost Line Item */}
            {showAddCostModal && selectedSheet && (
                <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-[#0a0a0f] border border-gray-800 rounded-2xl w-full max-w-lg p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                            <h3 className="text-lg font-black text-white">Add Cost Line Item</h3>
                            <button onClick={() => setShowAddCostModal(false)} className="text-gray-400 hover:text-white">
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>

                        <form onSubmit={handleAddLineItem} className="space-y-3">
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Category</label>
                                    <select
                                        value={newLineItem.category}
                                        onChange={(e) =>
                                            setNewLineItem({ ...newLineItem, category: e.target.value as CostCategory })
                                        }
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm text-white"
                                    >
                                        {COST_CATEGORIES.map((c) => (
                                            <option key={c} value={c}>
                                                {c}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Vendor / Crew</label>
                                    <input
                                        type="text"
                                        placeholder="e.g. ABC Supply Co."
                                        value={newLineItem.vendor}
                                        onChange={(e) => setNewLineItem({ ...newLineItem, vendor: e.target.value })}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm text-white"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Description</label>
                                <input
                                    type="text"
                                    required
                                    placeholder="e.g. OC Duration Flex Shingles + Ridge Cap (32 SQ)"
                                    value={newLineItem.description}
                                    onChange={(e) => setNewLineItem({ ...newLineItem, description: e.target.value })}
                                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm text-white"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Estimated Cost ($)</label>
                                    <input
                                        type="number"
                                        required
                                        placeholder="7500"
                                        value={newLineItem.estimatedCost}
                                        onChange={(e) => setNewLineItem({ ...newLineItem, estimatedCost: e.target.value })}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm font-mono text-white"
                                    />
                                </div>
                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Actual Cost ($)</label>
                                    <input
                                        type="number"
                                        placeholder="Leave blank to match est"
                                        value={newLineItem.actualCost}
                                        onChange={(e) => setNewLineItem({ ...newLineItem, actualCost: e.target.value })}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm font-mono text-white"
                                    />
                                </div>
                            </div>

                            {newLineItem.category === 'Materials' && (
                                <div className="grid grid-cols-3 gap-3 p-3 bg-sky-500/5 border border-sky-500/20 rounded-lg">
                                    <div>
                                        <label className="text-[10px] font-bold uppercase text-sky-400 block mb-1">PO #</label>
                                        <input
                                            type="text"
                                            placeholder="PO-2026-4501"
                                            value={newLineItem.poNumber}
                                            onChange={(e) => setNewLineItem({ ...newLineItem, poNumber: e.target.value })}
                                            className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs font-mono text-white"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold uppercase text-sky-400 block mb-1">Delivery Status</label>
                                        <select
                                            value={newLineItem.deliveryStatus}
                                            onChange={(e) =>
                                                setNewLineItem({
                                                    ...newLineItem,
                                                    deliveryStatus: e.target.value as PoDeliveryStatus,
                                                })
                                            }
                                            className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs text-white"
                                        >
                                            {PO_DELIVERY_STATUSES.map((st) => (
                                                <option key={st} value={st}>
                                                    {st}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold uppercase text-sky-400 block mb-1">Delivery Date</label>
                                        <input
                                            type="date"
                                            value={newLineItem.deliveryDate}
                                            onChange={(e) => setNewLineItem({ ...newLineItem, deliveryDate: e.target.value })}
                                            className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs text-white"
                                        />
                                    </div>
                                </div>
                            )}

                            <div className="flex items-center justify-between pt-2">
                                <span className="text-xs text-gray-300 font-semibold">Mark bill as Paid</span>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={newLineItem.paid}
                                    onClick={() => setNewLineItem({ ...newLineItem, paid: !newLineItem.paid })}
                                    className={cn(
                                        'relative inline-flex h-6 w-11 items-center rounded-full transition-colors',
                                        newLineItem.paid ? 'bg-emerald-500' : 'bg-gray-700'
                                    )}
                                >
                                    <span
                                        className={cn(
                                            'inline-block h-4 w-4 transform rounded-full bg-white transition-transform',
                                            newLineItem.paid ? 'translate-x-6' : 'translate-x-1'
                                        )}
                                    />
                                </button>
                            </div>

                            <div className="flex justify-end gap-3 pt-3 border-t border-gray-800">
                                <Button type="button" variant="secondary" onClick={() => setShowAddCostModal(false)}>
                                    Cancel
                                </Button>
                                <Button type="submit">Save</Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </PageContainer>
    );
};

export default JobCostingPage;
