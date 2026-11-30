import {
    collection,
    doc,
    setDoc,
    deleteDoc,
    onSnapshot,
    getDocs,
} from 'firebase/firestore';
import { db } from './firebase';

export type CostCategory =
    | 'Materials'
    | 'Subcontractor Labor'
    | 'Permits & Dumpster'
    | 'Sales Commission'
    | 'Overhead & Misc';

export type PoDeliveryStatus =
    | 'Not Ordered'
    | 'Ordered'
    | 'Scheduled'
    | 'Delivered'
    | 'Backordered';

export interface CostLineItem {
    id: string;
    category: CostCategory;
    description: string;
    vendor: string;
    estimatedCost: number;
    actualCost: number;
    paid: boolean;
    poNumber?: string;
    deliveryStatus?: PoDeliveryStatus;
    deliveryDate?: string;
    notes?: string;
}

export interface JobCostingSheet {
    id: string;
    projectId?: string;
    jobNumber: string;
    jobName: string;
    clientName: string;
    propertyAddress: string;
    stage: string;
    jobType: 'Residential' | 'Commercial';
    contractPrice: number;
    supplementsApproved: number;
    collectedAmount: number;
    targetMarginPct: number;
    lineItems: CostLineItem[];
    updatedAt: string;
    createdAt: string;
}

export interface JobMetrics {
    totalRevenue: number;
    totalEstimatedCost: number;
    totalActualCost: number;
    costVariance: number;
    grossProfit: number;
    grossMarginPct: number;
    balanceDue: number;
    paidOutTotal: number;
    unpaidBillsTotal: number;
    health: 'healthy' | 'watch' | 'critical';
    categoryTotals: Record<CostCategory, { estimated: number; actual: number }>;
}

const COLLECTION = 'job_costing_sheets';
const CACHE_KEY = 'rhive_job_costing_sheets_v1';

export const COST_CATEGORIES: CostCategory[] = [
    'Materials',
    'Subcontractor Labor',
    'Permits & Dumpster',
    'Sales Commission',
    'Overhead & Misc',
];

export const PO_DELIVERY_STATUSES: PoDeliveryStatus[] = [
    'Not Ordered',
    'Ordered',
    'Scheduled',
    'Delivered',
    'Backordered',
];

export const DEFAULT_JOB_SHEETS: JobCostingSheet[] = [
    {
        id: 'jc-unphc-escalante-b3',
        jobNumber: 'RC-2026-081',
        jobName: 'Escalante Park — Building 3 Flat Roof (14,434 sq ft)',
        clientName: 'UNPHC (Utah Non-Profit Housing Corp)',
        propertyAddress: '1050 N 300 W, Salt Lake City, UT 84103',
        stage: 'Stage 7: INSTALL (In Progress)',
        jobType: 'Commercial',
        contractPrice: 118500,
        supplementsApproved: 6400,
        collectedAmount: 59250,
        targetMarginPct: 35,
        createdAt: '2026-10-01T09:00:00.000Z',
        updatedAt: '2026-11-26T15:30:00.000Z',
        lineItems: [
            {
                id: 'li-1',
                category: 'Materials',
                description: '.060mil TPO Membrane, ISO Insulation & Fasteners',
                vendor: 'ABC Supply Co. (Salt Lake)',
                estimatedCost: 42500,
                actualCost: 43850,
                paid: true,
                poNumber: 'PO-2026-4412',
                deliveryStatus: 'Delivered',
                deliveryDate: '2026-11-18',
            },
            {
                id: 'li-2',
                category: 'Materials',
                description: 'Custom Edge Metal, Drain Sumps & Coping Cap',
                vendor: 'SRS Distribution',
                estimatedCost: 6200,
                actualCost: 6150,
                paid: false,
                poNumber: 'PO-2026-4419',
                deliveryStatus: 'Scheduled',
                deliveryDate: '2026-11-29',
            },
            {
                id: 'li-3',
                category: 'Subcontractor Labor',
                description: 'Commercial TPO Crew — Tear-Off & Mechanically Attached Install',
                vendor: 'Apex Commercial Roofing Crew',
                estimatedCost: 24800,
                actualCost: 25400,
                paid: false,
            },
            {
                id: 'li-4',
                category: 'Permits & Dumpster',
                description: 'SLC Commercial Permit + 3x 30-Yard Roll-Off Dumpsters',
                vendor: 'Salt Lake City / Waste Management',
                estimatedCost: 3100,
                actualCost: 2950,
                paid: true,
            },
            {
                id: 'li-5',
                category: 'Sales Commission',
                description: 'Account Executive Commission (6%)',
                vendor: 'Internal Payroll',
                estimatedCost: 7110,
                actualCost: 7494,
                paid: false,
            },
        ],
    },
    {
        id: 'jc-henderson-sandy',
        jobNumber: 'RC-2026-094',
        jobName: 'Henderson Residence — OC Duration Flex Replacement (32 SQ)',
        clientName: 'Marcus & Elena Henderson',
        propertyAddress: '9420 S Wasatch Blvd, Sandy, UT 84092',
        stage: 'Stage 9: INVOICING (Balance Due)',
        jobType: 'Residential',
        contractPrice: 24800,
        supplementsApproved: 3150,
        collectedAmount: 12400,
        targetMarginPct: 35,
        createdAt: '2026-10-18T11:00:00.000Z',
        updatedAt: '2026-11-27T10:15:00.000Z',
        lineItems: [
            {
                id: 'li-h1',
                category: 'Materials',
                description: 'Owens Corning Duration Flex Shingles, RhinoRoof, Ice & Water',
                vendor: 'ABC Supply Co. (Draper)',
                estimatedCost: 7600,
                actualCost: 7820,
                paid: true,
                poNumber: 'PO-2026-4488',
                deliveryStatus: 'Delivered',
                deliveryDate: '2026-11-20',
            },
            {
                id: 'li-h2',
                category: 'Subcontractor Labor',
                description: 'Residential Crew — 32 SQ Tear-Off, 4 Sheets OSB, Install',
                vendor: 'Wasatch Peak Installers',
                estimatedCost: 4800,
                actualCost: 5050,
                paid: true,
            },
            {
                id: 'li-h3',
                category: 'Permits & Dumpster',
                description: 'Sandy City Permit + 20-Yard Trailer Haul',
                vendor: 'Sandy City / Bin There Dump That',
                estimatedCost: 950,
                actualCost: 920,
                paid: true,
            },
            {
                id: 'li-h4',
                category: 'Sales Commission',
                description: 'Rep Commission (10% of Contract + Supplement)',
                vendor: 'Internal Payroll',
                estimatedCost: 2480,
                actualCost: 2795,
                paid: false,
            },
            {
                id: 'li-h5',
                category: 'Overhead & Misc',
                description: 'OC Preferred Warranty Registration & Magnetic Sweep',
                vendor: 'Owens Corning / RHIVE Ops',
                estimatedCost: 450,
                actualCost: 450,
                paid: true,
            },
        ],
    },
];

export const calculateJobMetrics = (sheet: JobCostingSheet): JobMetrics => {
    const totalRevenue = (Number(sheet.contractPrice) || 0) + (Number(sheet.supplementsApproved) || 0);
    const categoryTotals: Record<CostCategory, { estimated: number; actual: number }> = {
        Materials: { estimated: 0, actual: 0 },
        'Subcontractor Labor': { estimated: 0, actual: 0 },
        'Permits & Dumpster': { estimated: 0, actual: 0 },
        'Sales Commission': { estimated: 0, actual: 0 },
        'Overhead & Misc': { estimated: 0, actual: 0 },
    };

    let totalEstimatedCost = 0;
    let totalActualCost = 0;
    let paidOutTotal = 0;
    let unpaidBillsTotal = 0;

    for (const item of sheet.lineItems || []) {
        const est = Number(item.estimatedCost) || 0;
        const act = Number(item.actualCost) || 0;
        totalEstimatedCost += est;
        totalActualCost += act;
        if (item.paid) {
            paidOutTotal += act;
        } else {
            unpaidBillsTotal += act;
        }
        if (categoryTotals[item.category]) {
            categoryTotals[item.category].estimated += est;
            categoryTotals[item.category].actual += act;
        }
    }

    const costVariance = totalActualCost - totalEstimatedCost;
    const grossProfit = totalRevenue - totalActualCost;
    const grossMarginPct = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;
    const balanceDue = Math.max(0, totalRevenue - (Number(sheet.collectedAmount) || 0));

    const target = Number(sheet.targetMarginPct) || 30;
    const health: 'healthy' | 'watch' | 'critical' =
        grossMarginPct >= target
            ? 'healthy'
            : grossMarginPct >= Math.max(18, target - 10)
            ? 'watch'
            : 'critical';

    return {
        totalRevenue,
        totalEstimatedCost,
        totalActualCost,
        costVariance,
        grossProfit,
        grossMarginPct,
        balanceDue,
        paidOutTotal,
        unpaidBillsTotal,
        health,
        categoryTotals,
    };
};

export const loadCachedJobSheets = (): JobCostingSheet[] => {
    try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
    } catch {
        // ignore
    }
    return DEFAULT_JOB_SHEETS;
};

export const subscribeToJobCostingSheets = (
    callback: (sheets: JobCostingSheet[]) => void
): (() => void) => {
    try {
        const colRef = collection(db, COLLECTION);

        // Seed defaults if collection is empty
        getDocs(colRef)
            .then((snap) => {
                if (snap.empty) {
                    DEFAULT_JOB_SHEETS.forEach((sheet) => {
                        setDoc(doc(db, COLLECTION, sheet.id), sheet, { merge: true }).catch(() => {});
                    });
                }
            })
            .catch(() => {});

        return onSnapshot(
            colRef,
            (snap) => {
                if (snap.empty) {
                    callback(loadCachedJobSheets());
                    return;
                }
                const list: JobCostingSheet[] = snap.docs
                    .map((d) => ({ ...(d.data() as JobCostingSheet), id: d.id }))
                    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
                try {
                    localStorage.setItem(CACHE_KEY, JSON.stringify(list));
                } catch {
                    // ignore
                }
                callback(list);
            },
            (err) => {
                console.warn('[jobCostingService.subscribe] Fallback to cache:', err?.message);
                callback(loadCachedJobSheets());
            }
        );
    } catch {
        callback(loadCachedJobSheets());
        return () => {};
    }
};

export const saveJobCostingSheet = async (
    sheet: JobCostingSheet
): Promise<{ success: boolean; error?: string }> => {
    const updated: JobCostingSheet = {
        ...sheet,
        updatedAt: new Date().toISOString(),
    };
    try {
        // Update local cache optimistically
        const current = loadCachedJobSheets();
        const idx = current.findIndex((s) => s.id === updated.id);
        const next = idx >= 0 ? current.map((s) => (s.id === updated.id ? updated : s)) : [updated, ...current];
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(next));
        } catch {
            // ignore
        }

        await setDoc(doc(db, COLLECTION, updated.id), updated, { merge: true });
        return { success: true };
    } catch (err: any) {
        return { success: false, error: err?.message || 'Failed to save worksheet' };
    }
};

export const deleteJobCostingSheet = async (
    sheetId: string
): Promise<{ success: boolean; error?: string }> => {
    try {
        const current = loadCachedJobSheets().filter((s) => s.id !== sheetId);
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(current));
        } catch {
            // ignore
        }
        await deleteDoc(doc(db, COLLECTION, sheetId));
        return { success: true };
    } catch (err: any) {
        return { success: false, error: err?.message || 'Failed to delete worksheet' };
    }
};
