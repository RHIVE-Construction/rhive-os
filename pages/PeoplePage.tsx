import React, { useState, useEffect, useMemo } from 'react';
import PageContainer from '../components/PageContainer';
import Button from '../components/Button';
import { useNavigation } from '../contexts/NavigationContext';
import {
    firestoreService,
    accountService,
    projectService,
    crmInboxService,
} from '../lib/firebaseService';
import {
    loadCachedCrmCustomization,
    subscribeToCrmCustomization,
} from '../lib/crmCustomizationService';
import { cn } from '../lib/utils';
import {
    UsersIcon,
    MailIcon,
    PhoneIcon,
    SearchIcon,
    PlusIcon,
    XIcon,
    Check,
} from '../components/icons';
import { SlidersHorizontal, Tag as TagIcon } from 'lucide-react';

interface PersonRecord {
    id: string;
    name: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    address: string;
    stage: string;
    source: string;
    tags: string[];
    createdAt: string;
    collection: 'contacts' | 'accounts' | 'projects';
    rawId: string;
}

type FilterField =
    | 'name'
    | 'firstName'
    | 'lastName'
    | 'phone'
    | 'email'
    | 'address'
    | 'stage'
    | 'source'
    | 'tags';

type FilterOperator = 'contains' | 'not_empty' | 'is_empty' | 'equals';

interface ActiveFilter {
    id: string;
    field: FilterField;
    operator: FilterOperator;
    value: string;
}

interface SavedSmartList {
    id: string;
    name: string;
    filters: ActiveFilter[];
}

const FILTER_FIELDS: Array<{ field: FilterField; label: string; group: string }> = [
    { field: 'name', label: 'Name', group: 'DETAILS' },
    { field: 'firstName', label: 'First Name', group: 'DETAILS' },
    { field: 'lastName', label: 'Last Name', group: 'DETAILS' },
    { field: 'phone', label: 'Phone', group: 'DETAILS' },
    { field: 'email', label: 'Email', group: 'DETAILS' },
    { field: 'address', label: 'Address', group: 'DETAILS' },
    { field: 'stage', label: 'Stage', group: 'PIPELINE' },
    { field: 'source', label: 'Source', group: 'PIPELINE' },
    { field: 'tags', label: 'Tags', group: 'PIPELINE' },
];

const SMART_LISTS_KEY = 'rhive_people_smart_lists_v1';

const AVATAR_COLORS = [
    'bg-[#ec028b]/20 text-[#ec028b] border-[#ec028b]/40',
    'bg-sky-500/20 text-sky-300 border-sky-500/40',
    'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    'bg-amber-500/20 text-amber-300 border-amber-500/40',
    'bg-purple-500/20 text-purple-300 border-purple-500/40',
];

const getInitials = (name: string) => {
    const cleaned = name.replace(/\[[^\]]*\]/g, '').replace(/[^a-zA-Z0-9\s]/g, '').trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

const normalizeTimestamp = (val: any): string => {
    if (!val) return '';
    if (typeof val === 'string') return val;
    if (typeof val === 'number') {
        const d = new Date(val);
        return isNaN(d.getTime()) ? '' : d.toISOString();
    }
    if (typeof val?.toDate === 'function') {
        try {
            return val.toDate().toISOString();
        } catch {
            return '';
        }
    }
    if (typeof val?.seconds === 'number') {
        const d = new Date(val.seconds * 1000);
        return isNaN(d.getTime()) ? '' : d.toISOString();
    }
    return '';
};

const formatDateShort = (iso: string) => {
    if (!iso || typeof iso !== 'string') return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const PeoplePage: React.FC = () => {
    const { setActivePageId, setSelectedContactId } = useNavigation();

    // Live Firestore collections
    const [contactsRaw, setContactsRaw] = useState<any[]>([]);
    const [accountsRaw, setAccountsRaw] = useState<any[]>([]);
    const [projectsRaw, setProjectsRaw] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [customTags, setCustomTags] = useState<string[]>(() => loadCachedCrmCustomization().tags || []);

    // UI state
    const [searchQuery, setSearchQuery] = useState('');
    const [activeSmartList, setActiveSmartList] = useState<string>('all');
    const [savedLists, setSavedLists] = useState<SavedSmartList[]>(() => {
        try {
            const raw = localStorage.getItem(SMART_LISTS_KEY);
            if (raw) return JSON.parse(raw);
        } catch {
            // ignore
        }
        return [];
    });

    // Right-hand Filter Builder Panel (collapsed by default so table has full width)
    const [showFilterPanel, setShowFilterPanel] = useState(false);
    const [filterDropdownOpen, setFilterDropdownOpen] = useState(false);
    const [filterFieldSearch, setFilterFieldSearch] = useState('');
    const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);

    // Selection & Pagination
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [currentPage, setCurrentPage] = useState(1);
    const [pageSize, setPageSize] = useState(50);

    // Modals & Toasts
    const [toast, setToast] = useState<string | null>(null);
    const [showBatchEmailModal, setShowBatchEmailModal] = useState(false);
    const [showSaveListModal, setShowSaveListModal] = useState(false);
    const [newListName, setNewListName] = useState('');
    const [showTagModal, setShowTagModal] = useState(false);
    const [tagToApply, setTagToApply] = useState('');

    // Batch Email Composer State
    const [batchSubject, setBatchSubject] = useState('');
    const [batchBody, setBatchBody] = useState(
        'Hi {{first_name}},\n\nChecking in from RHIVE Construction! Let us know if you have any questions about your roof or upcoming project.\n\nBest,\nRHIVE Construction Team\n(435) 417-6637'
    );
    const [batchIsHtml, setBatchIsHtml] = useState(false);
    const [batchSending, setBatchSending] = useState(false);

    const notify = (msg: string) => {
        setToast(msg);
        setTimeout(() => setToast(null), 3200);
    };

    useEffect(() => {
        const unsubContacts = firestoreService.subscribeToDocuments('contacts', (data: any[]) => {
            setContactsRaw(data || []);
            setLoading(false);
        });
        const unsubAccounts = accountService.subscribe((data: any[]) => {
            setAccountsRaw(data || []);
            setLoading(false);
        });
        const unsubProjects = projectService.subscribe((data: any[]) => {
            setProjectsRaw(data || []);
            setLoading(false);
        });
        const unsubCustom = subscribeToCrmCustomization((cfg) => {
            setCustomTags(cfg.tags || []);
        });
        return () => {
            unsubContacts();
            unsubAccounts();
            unsubProjects();
            unsubCustom();
        };
    }, []);

    // Merge and deduplicate all people across contacts, accounts, and projects
    const allPeople = useMemo<PersonRecord[]>(() => {
        const map = new Map<string, PersonRecord>();

        const addOrMerge = (rec: PersonRecord) => {
            const emailKey = rec.email.trim().toLowerCase();
            const fallbackKey = `${rec.name.trim().toLowerCase()}|${rec.phone.replace(/\D/g, '')}`;
            const key = emailKey || fallbackKey;
            if (!key || key === '|') return;

            const existing = map.get(key);
            if (!existing) {
                map.set(key, rec);
            } else {
                // Fill in any missing fields on existing record
                if (!existing.phone && rec.phone) existing.phone = rec.phone;
                if (!existing.email && rec.email) existing.email = rec.email;
                if (!existing.address && rec.address) existing.address = rec.address;
                if (!existing.stage && rec.stage) existing.stage = rec.stage;
                if (rec.tags.length > 0) {
                    existing.tags = Array.from(new Set([...existing.tags, ...rec.tags]));
                }
            }
        };

        // 1. Contacts collection
        for (const c of contactsRaw) {
            const first = String(c.first_name || c.firstName || '').trim();
            const last = String(c.last_name || c.lastName || '').trim();
            const full =
                [first, last].filter(Boolean).join(' ') ||
                String(c.full_name || c.name || '').trim() ||
                String(c.email || '').split('@')[0] ||
                'Unnamed Contact';
            const split = full.split(/\s+/);
            addOrMerge({
                id: `contact-${c.id}`,
                rawId: c.id,
                collection: 'contacts',
                name: full,
                firstName: first || split[0] || '',
                lastName: last || split.slice(1).join(' ') || '',
                email: String(c.email || c.email_address || '').trim(),
                phone: String(c.phone || c.mobile || c.phone_number || '').trim(),
                address: String(
                    c.address || c.mailingAddress || c.projectAddress || c.billingAddress || ''
                ).trim(),
                stage: String(c.stage || c.current_stage || '').trim(),
                source: String(c.leadSource || c.role || c.contactType || 'Contacts').trim(),
                tags: Array.isArray(c.tags) ? c.tags.map((t: any) => String(t)) : [],
                createdAt: normalizeTimestamp(c.created_at || c.createdAt || c.updated_at),
            });
        }

        // 2. Accounts / Customers collection
        for (const a of accountsRaw) {
            const pc = a.primary_contact || {};
            const full =
                String(pc.name || a.contact_name || a.name || '').trim() ||
                String(pc.email || a.email || '').split('@')[0] ||
                'Unnamed Customer';
            const split = full.split(/\s+/);
            addOrMerge({
                id: `account-${a.id}`,
                rawId: a.id,
                collection: 'accounts',
                name: full,
                firstName: split[0] || '',
                lastName: split.slice(1).join(' ') || '',
                email: String(pc.email || a.email || '').trim(),
                phone: String(pc.phone || a.phone || '').trim(),
                address: String(a.billing_address || a.address || '').trim(),
                stage: String(a.current_stage || a.stage || '').trim(),
                source: String(a.customer_type || 'Customer Account').trim(),
                tags: Array.isArray(a.tags) ? a.tags.map((t: any) => String(t)) : [],
                createdAt: normalizeTimestamp(a.created_at || a.createdAt || a.updated_at),
            });
        }

        // 3. Projects / Leads collection
        for (const p of projectsRaw) {
            const email = String(p.email || p.contact_email || p.customer_email || '').trim();
            const phone = String(p.phone || p.contact_phone || p.customer_phone || '').trim();
            const full = String(p.contact_name || p.customer_name || p.name || '').trim();
            if (!email && !phone) continue;
            const split = full.split(/\s+/);
            addOrMerge({
                id: `project-${p.id}`,
                rawId: p.id,
                collection: 'projects',
                name: full || email.split('@')[0] || 'Project Lead',
                firstName: split[0] || '',
                lastName: split.slice(1).join(' ') || '',
                email,
                phone,
                address: String(p.property_address || p.property?.address || '').trim(),
                stage: String(p.current_stage || p.stage || '').trim(),
                source: String(p.lead_source || 'Project Pipeline').trim(),
                tags: Array.isArray(p.tags) ? p.tags.map((t: any) => String(t)) : [],
                createdAt: normalizeTimestamp(p.created_at || p.createdAt || p.last_updated),
            });
        }

        return Array.from(map.values()).sort((a, b) =>
            String(b.createdAt || '').localeCompare(String(a.createdAt || '')) ||
            String(a.name || '').localeCompare(String(b.name || ''))
        );
    }, [contactsRaw, accountsRaw, projectsRaw]);

    // Built-in Smart List counts
    const smartListCounts = useMemo(() => {
        const hasEmail = allPeople.filter((p) => p.email.includes('@')).length;
        const hasPhone = allPeople.filter((p) => p.phone.replace(/\D/g, '').length >= 7).length;
        const leads = allPeople.filter((p) => p.stage.toLowerCase().includes('lead')).length;
        const quotes = allPeople.filter(
            (p) => p.stage.toLowerCase().includes('quote') || p.stage.toLowerCase().includes('estimate')
        ).length;
        const completed = allPeople.filter(
            (p) => p.stage.toLowerCase().includes('complet') || p.stage.toLowerCase().includes('past')
        ).length;
        return { all: allPeople.length, hasEmail, hasPhone, leads, quotes, completed };
    }, [allPeople]);

    // Apply Smart List + Active Filters + Search Query
    const filteredPeople = useMemo(() => {
        return allPeople.filter((person) => {
            // Built-in smart list filter
            if (activeSmartList === 'has_email' && !person.email.includes('@')) return false;
            if (activeSmartList === 'has_phone' && person.phone.replace(/\D/g, '').length < 7) return false;
            if (activeSmartList === 'leads' && !person.stage.toLowerCase().includes('lead')) return false;
            if (
                activeSmartList === 'quotes' &&
                !person.stage.toLowerCase().includes('quote') &&
                !person.stage.toLowerCase().includes('estimate')
            ) {
                return false;
            }
            if (
                activeSmartList === 'completed' &&
                !person.stage.toLowerCase().includes('complet') &&
                !person.stage.toLowerCase().includes('past')
            ) {
                return false;
            }

            // Custom filter builder rules
            for (const f of activeFilters) {
                const rawVal =
                    f.field === 'tags' ? person.tags.join(', ') : String(person[f.field] || '');
                const valLower = rawVal.toLowerCase().trim();
                const targetLower = f.value.toLowerCase().trim();

                if (f.operator === 'not_empty' && !valLower) return false;
                if (f.operator === 'is_empty' && valLower) return false;
                if (f.operator === 'contains' && targetLower && !valLower.includes(targetLower)) return false;
                if (f.operator === 'equals' && targetLower && valLower !== targetLower) return false;
            }

            // Quick search bar
            const q = searchQuery.trim().toLowerCase();
            if (q) {
                const haystack = `${person.name} ${person.email} ${person.phone} ${person.address} ${person.stage} ${person.source} ${person.tags.join(' ')}`.toLowerCase();
                if (!haystack.includes(q)) return false;
            }

            return true;
        });
    }, [allPeople, activeSmartList, activeFilters, searchQuery]);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, activeSmartList, activeFilters, pageSize]);

    const totalPages = Math.max(1, Math.ceil(filteredPeople.length / pageSize));
    const paginatedPeople = useMemo(() => {
        const start = (currentPage - 1) * pageSize;
        return filteredPeople.slice(start, start + pageSize);
    }, [filteredPeople, currentPage, pageSize]);

    // Target list for Batch Email / Copy / Export: selected rows if any, else all filtered rows
    const actionTargetPeople = useMemo(() => {
        if (selectedIds.size > 0) {
            return filteredPeople.filter((p) => selectedIds.has(p.id));
        }
        return filteredPeople;
    }, [filteredPeople, selectedIds]);

    const emailableTargets = useMemo(
        () => actionTargetPeople.filter((p) => p.email.includes('@')),
        [actionTargetPeople]
    );

    const toggleSelectPerson = (id: string) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const toggleSelectPage = () => {
        const allPageSelected =
            paginatedPeople.length > 0 && paginatedPeople.every((p) => selectedIds.has(p.id));
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (allPageSelected) {
                paginatedPeople.forEach((p) => next.delete(p.id));
            } else {
                paginatedPeople.forEach((p) => next.add(p.id));
            }
            return next;
        });
    };

    const addFilterField = (field: FilterField) => {
        setActiveFilters((prev) => [
            ...prev,
            {
                id: `flt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                field,
                operator: field === 'email' || field === 'phone' ? 'not_empty' : 'contains',
                value: '',
            },
        ]);
        setFilterDropdownOpen(false);
        setFilterFieldSearch('');
    };

    const updateFilter = (id: string, patch: Partial<ActiveFilter>) => {
        setActiveFilters((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
    };

    const removeFilter = (id: string) => {
        setActiveFilters((prev) => prev.filter((f) => f.id !== id));
    };

    const handleSaveSmartList = (e: React.FormEvent) => {
        e.preventDefault();
        if (!newListName.trim()) return;
        const created: SavedSmartList = {
            id: `smart-${Date.now()}`,
            name: newListName.trim(),
            filters: activeFilters,
        };
        const next = [...savedLists, created];
        setSavedLists(next);
        try {
            localStorage.setItem(SMART_LISTS_KEY, JSON.stringify(next));
        } catch {
            // ignore
        }
        setActiveSmartList(created.id);
        setNewListName('');
        setShowSaveListModal(false);
        notify(`Saved Smart List "${created.name}"`);
    };

    const handleApplySavedList = (list: SavedSmartList) => {
        setActiveSmartList(list.id);
        setActiveFilters(list.filters);
    };

    const handleCopyEmails = async () => {
        const emails = emailableTargets.map((p) => p.email).join(', ');
        if (!emails) {
            notify('No email addresses in current selection');
            return;
        }
        try {
            await navigator.clipboard.writeText(emails);
            notify(`Copied ${emailableTargets.length} email${emailableTargets.length === 1 ? '' : 's'} to clipboard`);
        } catch {
            notify('Could not access clipboard');
        }
    };

    const handleExportCsv = () => {
        const rows = [
            ['Name', 'First Name', 'Last Name', 'Phone', 'Email', 'Address', 'Stage', 'Source', 'Tags', 'Created'],
            ...actionTargetPeople.map((p) => [
                p.name,
                p.firstName,
                p.lastName,
                p.phone,
                p.email,
                p.address,
                p.stage,
                p.source,
                p.tags.join('; '),
                formatDateShort(p.createdAt),
            ]),
        ];
        const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `RHIVE_People_${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        notify(`Exported ${actionTargetPeople.length} people to CSV`);
    };

    const handleSendBatchEmail = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!batchSubject.trim() || !batchBody.trim() || emailableTargets.length === 0) return;
        setBatchSending(true);
        const res = await crmInboxService.sendBatchCampaign({
            campaignName: `[People Batch] ${batchSubject.trim()}`,
            subject: batchSubject.trim(),
            body: batchBody,
            isHtml: batchIsHtml,
            recipients: emailableTargets.map((p) => ({
                name: p.name,
                email: p.email,
                client_id: p.rawId,
                client_name: p.name,
                stage: p.stage || 'Lead',
            })),
            senderName: 'RHIVE Office',
            senderEmail: 'Office@RhiveConstruction.com',
        });
        setBatchSending(false);
        if (res.success) {
            setShowBatchEmailModal(false);
            setBatchSubject('');
            notify(`Batch email queued to ${emailableTargets.length} recipient${emailableTargets.length === 1 ? '' : 's'}!`);
        } else {
            notify(`Error: ${res.error || 'Failed to queue batch email'}`);
        }
    };

    const handleBulkApplyTag = async (e: React.FormEvent) => {
        e.preventDefault();
        const cleanTag = tagToApply.trim();
        if (!cleanTag || actionTargetPeople.length === 0) return;

        let updatedCount = 0;
        for (const person of actionTargetPeople) {
            const nextTags = Array.from(new Set([...person.tags, cleanTag]));
            try {
                await firestoreService.updateDocument(person.collection, person.rawId, { tags: nextTags });
                updatedCount++;
            } catch {
                // ignore individual doc errors
            }
        }
        setShowTagModal(false);
        setTagToApply('');
        notify(`Applied tag "${cleanTag}" to ${updatedCount} record${updatedCount === 1 ? '' : 's'}`);
    };

    const handleOpenProfile = (person: PersonRecord) => {
        if (person.collection === 'contacts') {
            setSelectedContactId(person.rawId);
            setActivePageId('E-10');
        } else {
            setActivePageId('E-CUSTOMERS');
        }
    };

    const allPageSelected =
        paginatedPeople.length > 0 && paginatedPeople.every((p) => selectedIds.has(p.id));

    return (
        <PageContainer
            title="People"
            description="Unified database directory of all contacts, customers, and emails — with Smart Lists, Filters, and Batch Email."
        >
            <div className="flex flex-col lg:flex-row gap-4 w-full min-w-0">
                {/* LEFT: Compact Smart Lists Sidebar */}
                <div className="lg:w-44 shrink-0 bg-black/75 border border-gray-800 rounded-xl p-3 space-y-3 self-start">
                    <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                        <span className="text-xs font-black uppercase tracking-widest text-[#ec028b] flex items-center gap-2">
                            <UsersIcon className="w-4 h-4" />
                            People
                        </span>
                        <button
                            onClick={() => setShowSaveListModal(true)}
                            className="text-[11px] font-bold text-gray-300 hover:text-[#ec028b] flex items-center gap-1"
                        >
                            <PlusIcon className="w-3.5 h-3.5" />
                            New List
                        </button>
                    </div>

                    <div className="space-y-1">
                        {[
                            { id: 'all', label: 'All People', count: smartListCounts.all },
                            { id: 'has_email', label: 'Has Email Address', count: smartListCounts.hasEmail },
                            { id: 'has_phone', label: 'Has Phone Number', count: smartListCounts.hasPhone },
                        ].map((item) => (
                            <button
                                key={item.id}
                                onClick={() => {
                                    setActiveSmartList(item.id);
                                    setActiveFilters([]);
                                }}
                                className={cn(
                                    'w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold transition-all',
                                    activeSmartList === item.id
                                        ? 'bg-[#ec028b]/15 text-white border border-[#ec028b]/50'
                                        : 'text-gray-400 hover:text-white hover:bg-gray-900'
                                )}
                            >
                                <span>{item.label}</span>
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-gray-900 border border-gray-800 text-gray-300">
                                    {item.count}
                                </span>
                            </button>
                        ))}
                    </div>

                    <div className="pt-2 border-t border-gray-800 space-y-1">
                        <p className="text-[10px] font-black uppercase tracking-widest text-gray-500 px-2 mb-1">
                            Smart Collections
                        </p>
                        {[
                            { id: 'leads', label: '1 - New Leads', count: smartListCounts.leads },
                            { id: 'quotes', label: '2 - Estimate & Quote', count: smartListCounts.quotes },
                            { id: 'completed', label: '3 - Completed / Past', count: smartListCounts.completed },
                        ].map((item) => (
                            <button
                                key={item.id}
                                onClick={() => {
                                    setActiveSmartList(item.id);
                                    setActiveFilters([]);
                                }}
                                className={cn(
                                    'w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-all',
                                    activeSmartList === item.id
                                        ? 'bg-[#ec028b]/15 text-white border border-[#ec028b]/50'
                                        : 'text-gray-400 hover:text-white hover:bg-gray-900'
                                )}
                            >
                                <span className="truncate">{item.label}</span>
                                <span className="font-mono text-[10px] text-gray-400">{item.count}</span>
                            </button>
                        ))}

                        {savedLists.map((list) => (
                            <button
                                key={list.id}
                                onClick={() => handleApplySavedList(list)}
                                className={cn(
                                    'w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-all',
                                    activeSmartList === list.id
                                        ? 'bg-[#ec028b]/15 text-white border border-[#ec028b]/50'
                                        : 'text-sky-300/80 hover:text-white hover:bg-gray-900'
                                )}
                            >
                                <span className="truncate">{list.name}</span>
                                <span className="font-mono text-[10px] text-gray-500">{list.filters.length}f</span>
                            </button>
                        ))}
                    </div>
                </div>

                {/* CENTER: Main People Directory Table */}
                <div className="flex-1 min-w-0 space-y-4">
                    {/* Top Toolbar (Showing X people + Bulk Actions + Search + Filters toggle) */}
                    <div className="bg-black/75 border border-gray-800 rounded-xl p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-3">
                                <h2 className="text-base font-black text-white">
                                    Showing <span className="text-[#ec028b] font-mono">{filteredPeople.length.toLocaleString()}</span> people
                                </h2>
                                {selectedIds.size > 0 && (
                                    <span className="text-xs font-mono px-2.5 py-1 rounded bg-[#ec028b]/15 border border-[#ec028b]/40 text-[#ec028b] flex items-center gap-2">
                                        {selectedIds.size} selected
                                        <button
                                            onClick={() => setSelectedIds(new Set())}
                                            className="hover:text-white"
                                            title="Clear selection"
                                        >
                                            <XIcon className="w-3 h-3" />
                                        </button>
                                    </span>
                                )}

                                {/* Bulk Action Buttons — matches Follow Up Boss toolbar */}
                                <div className="flex items-center gap-1.5">
                                    <button
                                        onClick={() => setShowBatchEmailModal(true)}
                                        title={`Batch Email (${emailableTargets.length} with email)`}
                                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#ec028b] hover:bg-[#ec028b]/90 text-white text-xs font-bold shadow-[0_0_12px_rgba(236,2,139,0.35)] transition-all"
                                    >
                                        <MailIcon className="w-3.5 h-3.5" />
                                        Batch Email ({emailableTargets.length})
                                    </button>
                                    <button
                                        onClick={() => setShowTagModal(true)}
                                        title="Add Tag to selected/filtered people"
                                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-700 hover:border-[#ec028b] text-gray-200 text-xs font-semibold transition-all"
                                    >
                                        <TagIcon className="w-3.5 h-3.5 text-[#ec028b]" />
                                        Tag
                                    </button>
                                    <button
                                        onClick={handleCopyEmails}
                                        title="Copy all emails in view"
                                        className="px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-700 hover:border-gray-500 text-gray-200 text-xs font-semibold transition-all"
                                    >
                                        Copy Emails
                                    </button>
                                    <button
                                        onClick={handleExportCsv}
                                        title="Export CSV"
                                        className="px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-700 hover:border-gray-500 text-gray-200 text-xs font-semibold transition-all"
                                    >
                                        Export CSV
                                    </button>
                                </div>
                            </div>

                            <div className="flex items-center gap-2">
                                {toast && (
                                    <span className="text-xs font-mono px-2.5 py-1 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300">
                                        {toast}
                                    </span>
                                )}
                                <button
                                    onClick={() => setShowFilterPanel((v) => !v)}
                                    className={cn(
                                        'flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold transition-all',
                                        showFilterPanel || activeFilters.length > 0
                                            ? 'bg-[#ec028b]/15 border-[#ec028b]/50 text-[#ec028b]'
                                            : 'bg-gray-900 border-gray-700 text-gray-300 hover:text-white'
                                    )}
                                >
                                    <SlidersHorizontal className="w-3.5 h-3.5" />
                                    Filters {activeFilters.length > 0 ? `(${activeFilters.length})` : ''}
                                </button>
                            </div>
                        </div>

                        {/* Search Bar */}
                        <div className="relative">
                            <SearchIcon className="w-4 h-4 text-gray-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search by name, email, phone, address, tag, or stage..."
                                className="w-full pl-10 pr-4 py-2 bg-black border border-gray-800 rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#ec028b]"
                            />
                        </div>
                    </div>

                    {/* Clean Flat People Table */}
                    <div className="bg-black/75 border border-gray-800 rounded-xl overflow-hidden">
                        {loading ? (
                            <div className="py-16 text-center text-gray-400 text-sm font-mono animate-pulse">
                                Syncing people & emails from Firestore…
                            </div>
                        ) : paginatedPeople.length === 0 ? (
                            <div className="py-16 text-center text-gray-400 text-sm">
                                No matching people found. Try clearing a filter or adjusting your search.
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                    <thead className="bg-gray-950 text-gray-400 uppercase text-[10px] tracking-wider border-b border-gray-800">
                                        <tr>
                                            <th className="py-3 px-2.5 w-9">
                                                {/* Quantum Selection Pill (NO CHECKBOXES) */}
                                                <button
                                                    type="button"
                                                    role="switch"
                                                    aria-checked={allPageSelected}
                                                    onClick={toggleSelectPage}
                                                    title="Select all on this page"
                                                    className={cn(
                                                        'w-5 h-5 rounded-full border flex items-center justify-center transition-all',
                                                        allPageSelected
                                                            ? 'bg-[#ec028b] border-[#ec028b] text-white'
                                                            : 'border-gray-600 hover:border-[#ec028b]'
                                                    )}
                                                >
                                                    {allPageSelected && <Check className="w-3 h-3" />}
                                                </button>
                                            </th>
                                            <th className="py-3 px-2">Name</th>
                                            <th className="py-3 px-2">Email</th>
                                            <th className="py-3 px-2">Phone</th>
                                            <th className="py-3 px-2.5 text-right">Created</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-800/70">
                                        {paginatedPeople.map((person, idx) => {
                                            const isSelected = selectedIds.has(person.id);
                                            const avatarStyle = AVATAR_COLORS[idx % AVATAR_COLORS.length];
                                            return (
                                                <tr
                                                    key={person.id}
                                                    className={cn(
                                                        'transition-colors',
                                                        isSelected ? 'bg-[#ec028b]/10' : 'hover:bg-gray-900/50'
                                                    )}
                                                >
                                                    <td className="py-2.5 px-2.5">
                                                        <button
                                                            type="button"
                                                            role="switch"
                                                            aria-checked={isSelected}
                                                            onClick={() => toggleSelectPerson(person.id)}
                                                            className={cn(
                                                                'w-5 h-5 rounded-full border flex items-center justify-center transition-all',
                                                                isSelected
                                                                    ? 'bg-[#ec028b] border-[#ec028b] text-white'
                                                                    : 'border-gray-700 hover:border-[#ec028b]'
                                                            )}
                                                        >
                                                            {isSelected && <Check className="w-3 h-3" />}
                                                        </button>
                                                    </td>
                                                    <td className="py-2.5 px-2 max-w-[190px]">
                                                        <button
                                                            onClick={() => handleOpenProfile(person)}
                                                            className="flex items-center gap-2 text-left group w-full min-w-0"
                                                        >
                                                            <div
                                                                className={cn(
                                                                    'w-7 h-7 rounded-full border flex items-center justify-center text-[10px] font-black shrink-0',
                                                                    avatarStyle
                                                                )}
                                                            >
                                                                {getInitials(person.name)}
                                                            </div>
                                                            <div className="min-w-0 flex-1">
                                                                <p className="text-xs font-bold text-white group-hover:text-[#ec028b] truncate">
                                                                    {person.name}
                                                                </p>
                                                                <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                                                    <span className="text-[10px] text-gray-500 truncate">
                                                                        {person.source}
                                                                    </span>
                                                                    {person.tags.slice(0, 2).map((t) => (
                                                                        <span
                                                                            key={t}
                                                                            className="text-[9px] px-1.5 rounded bg-gray-900 border border-gray-700 text-gray-300"
                                                                        >
                                                                            {t}
                                                                        </span>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        </button>
                                                    </td>
                                                    <td className="py-2.5 px-2 max-w-[200px]">
                                                        {person.email ? (
                                                            <button
                                                                onClick={() => {
                                                                    navigator.clipboard?.writeText(person.email);
                                                                    notify(`Copied ${person.email}`);
                                                                }}
                                                                title={`Click to copy ${person.email}`}
                                                                className="inline-flex items-center gap-1.5 text-sky-400 hover:text-sky-300 font-mono text-[11px] max-w-full"
                                                            >
                                                                <MailIcon className="w-3 h-3 shrink-0" />
                                                                <span className="truncate">{person.email}</span>
                                                            </button>
                                                        ) : (
                                                            <span className="text-gray-600">—</span>
                                                        )}
                                                    </td>
                                                    <td className="py-2.5 px-2 font-mono text-[11px] text-gray-300 whitespace-nowrap">
                                                        {person.phone ? (
                                                            <span className="inline-flex items-center gap-1">
                                                                <PhoneIcon className="w-3 h-3 text-gray-500 shrink-0" />
                                                                {person.phone}
                                                            </span>
                                                        ) : (
                                                            <span className="text-gray-600">—</span>
                                                        )}
                                                    </td>
                                                    <td className="py-2.5 px-2.5 font-mono text-[11px] text-gray-400 whitespace-nowrap text-right">
                                                        {formatDateShort(person.createdAt)}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        {/* Pagination Footer */}
                        {filteredPeople.length > 0 && (
                            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-gray-800 bg-gray-950/60 text-xs text-gray-400">
                                <div className="flex items-center gap-2">
                                    <span>Rows per page:</span>
                                    <select
                                        value={pageSize}
                                        onChange={(e) => setPageSize(Number(e.target.value))}
                                        className="bg-black border border-gray-700 rounded px-2 py-1 text-white"
                                    >
                                        <option value={25}>25</option>
                                        <option value={50}>50</option>
                                        <option value={100}>100</option>
                                        <option value={250}>250</option>
                                    </select>
                                </div>
                                <div className="flex items-center gap-2 font-mono">
                                    <span>
                                        Page {currentPage} of {totalPages}
                                    </span>
                                    <button
                                        disabled={currentPage <= 1}
                                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                                        className="px-2.5 py-1 rounded border border-gray-700 text-white disabled:opacity-30 hover:border-[#ec028b]"
                                    >
                                        Prev
                                    </button>
                                    <button
                                        disabled={currentPage >= totalPages}
                                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                                        className="px-2.5 py-1 rounded border border-gray-700 text-white disabled:opacity-30 hover:border-[#ec028b]"
                                    >
                                        Next
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* RIGHT: Follow Up Boss–style Filter Builder Panel (toggleable via Filters button) */}
                {showFilterPanel && (
                    <div className="lg:w-64 shrink-0 bg-black/75 border border-gray-800 rounded-xl p-4 space-y-4 self-start">
                        <div className="relative">
                            <input
                                type="text"
                                value={filterFieldSearch}
                                onFocus={() => setFilterDropdownOpen(true)}
                                onChange={(e) => {
                                    setFilterFieldSearch(e.target.value);
                                    setFilterDropdownOpen(true);
                                }}
                                placeholder="Add a filter"
                                className="w-full px-3 py-2 bg-black border border-gray-700 rounded-lg text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#ec028b]"
                            />

                            {filterDropdownOpen && (
                                <div className="absolute left-0 right-0 mt-1 bg-[#0b0b12] border border-gray-700 rounded-xl shadow-2xl z-30 max-h-64 overflow-y-auto py-1">
                                    <div className="px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-gray-500">
                                        Details & Pipeline
                                    </div>
                                    {FILTER_FIELDS.filter((f) =>
                                        f.label.toLowerCase().includes(filterFieldSearch.toLowerCase())
                                    ).map((f) => (
                                        <button
                                            key={f.field}
                                            onClick={() => addFilterField(f.field)}
                                            className="w-full text-left px-3 py-2 text-xs text-gray-200 hover:bg-[#ec028b]/15 hover:text-white flex items-center justify-between"
                                        >
                                            <span>{f.label}</span>
                                            <PlusIcon className="w-3.5 h-3.5 text-gray-500" />
                                        </button>
                                    ))}
                                    <button
                                        onClick={() => setFilterDropdownOpen(false)}
                                        className="w-full text-center py-1.5 text-[10px] text-gray-500 hover:text-white border-t border-gray-800 mt-1"
                                    >
                                        Close
                                    </button>
                                </div>
                            )}
                        </div>

                        {activeFilters.length === 0 ? (
                            <div className="py-10 text-center space-y-2 text-gray-500">
                                <SlidersHorizontal className="w-7 h-7 mx-auto opacity-40" />
                                <p className="text-xs font-semibold">No filters added yet</p>
                                <p className="text-[11px] text-gray-600">
                                    Click &quot;Add a filter&quot; above to filter by Email, Phone, Name, Address, Stage, or Tags.
                                </p>
                            </div>
                        ) : (
                            <div className="space-y-3">
                                {activeFilters.map((flt) => {
                                    const meta = FILTER_FIELDS.find((f) => f.field === flt.field);
                                    return (
                                        <div
                                            key={flt.id}
                                            className="p-3 rounded-lg bg-gray-950 border border-gray-800 space-y-2"
                                        >
                                            <div className="flex items-center justify-between">
                                                <span className="text-[11px] font-bold text-[#ec028b] uppercase tracking-wider">
                                                    {meta?.label || flt.field}
                                                </span>
                                                <button
                                                    onClick={() => removeFilter(flt.id)}
                                                    className="text-gray-500 hover:text-red-400"
                                                >
                                                    <XIcon className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                            <select
                                                value={flt.operator}
                                                onChange={(e) =>
                                                    updateFilter(flt.id, {
                                                        operator: e.target.value as FilterOperator,
                                                    })
                                                }
                                                className="w-full bg-black border border-gray-700 rounded px-2 py-1 text-xs text-white"
                                            >
                                                <option value="contains">Contains</option>
                                                <option value="equals">Equals</option>
                                                <option value="not_empty">Is not empty</option>
                                                <option value="is_empty">Is empty</option>
                                            </select>
                                            {(flt.operator === 'contains' || flt.operator === 'equals') && (
                                                <input
                                                    type="text"
                                                    value={flt.value}
                                                    onChange={(e) => updateFilter(flt.id, { value: e.target.value })}
                                                    placeholder={`Enter ${meta?.label.toLowerCase() || 'value'}...`}
                                                    className="w-full bg-black border border-gray-700 rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#ec028b]"
                                                />
                                            )}
                                        </div>
                                    );
                                })}

                                <div className="flex items-center justify-between pt-2 border-t border-gray-800">
                                    <button
                                        onClick={() => setActiveFilters([])}
                                        className="text-xs text-gray-400 hover:text-white"
                                    >
                                        Clear all
                                    </button>
                                    <button
                                        onClick={() => setShowSaveListModal(true)}
                                        className="text-xs font-bold text-[#ec028b] hover:underline"
                                    >
                                        Save as Smart List
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* MODAL: Batch Email Composer */}
            {showBatchEmailModal && (
                <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-[#0a0a0f] border border-gray-800 rounded-2xl w-full max-w-2xl p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                            <div>
                                <h3 className="text-lg font-black text-white flex items-center gap-2">
                                    <MailIcon className="w-5 h-5 text-[#ec028b]" />
                                    Batch Email ({emailableTargets.length} recipients)
                                </h3>
                                <p className="text-xs text-gray-400 mt-0.5">
                                    Sending from <span className="text-white font-mono">Office@RhiveConstruction.com</span> •
                                    Supports <code className="text-[#ec028b]">{'{{first_name}}'}</code> &amp;{' '}
                                    <code className="text-[#ec028b]">{'{{client_name}}'}</code>
                                </p>
                            </div>
                            <button
                                onClick={() => setShowBatchEmailModal(false)}
                                className="text-gray-400 hover:text-white"
                            >
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>

                        {emailableTargets.length === 0 ? (
                            <div className="py-8 text-center text-amber-300 text-sm">
                                None of the selected/filtered people have an email address.
                            </div>
                        ) : (
                            <form onSubmit={handleSendBatchEmail} className="space-y-3">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-gray-400">
                                        Preview recipients:{' '}
                                        <span className="text-gray-200 font-mono">
                                            {emailableTargets
                                                .slice(0, 3)
                                                .map((p) => p.email)
                                                .join(', ')}
                                            {emailableTargets.length > 3 ? ` +${emailableTargets.length - 3} more` : ''}
                                        </span>
                                    </span>
                                    <div className="flex items-center gap-2">
                                        <span className="text-[11px] text-gray-400">Raw HTML</span>
                                        <button
                                            type="button"
                                            role="switch"
                                            aria-checked={batchIsHtml}
                                            onClick={() => setBatchIsHtml((v) => !v)}
                                            className={cn(
                                                'relative inline-flex h-5 w-9 items-center rounded-full transition-colors',
                                                batchIsHtml ? 'bg-[#ec028b]' : 'bg-gray-700'
                                            )}
                                        >
                                            <span
                                                className={cn(
                                                    'inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform',
                                                    batchIsHtml ? 'translate-x-4' : 'translate-x-1'
                                                )}
                                            />
                                        </button>
                                    </div>
                                </div>

                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">
                                        Subject
                                    </label>
                                    <input
                                        type="text"
                                        required
                                        placeholder="e.g. Seasonal Roof Checkup — RHIVE Construction"
                                        value={batchSubject}
                                        onChange={(e) => setBatchSubject(e.target.value)}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#ec028b]"
                                    />
                                </div>

                                <div>
                                    <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">
                                        Message Body {batchIsHtml ? '(Raw HTML)' : '(Plain Text)'}
                                    </label>
                                    <textarea
                                        required
                                        rows={8}
                                        value={batchBody}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            setBatchBody(val);
                                            if (!batchIsHtml && /<\s*(html|body|table|div|p|h1|h2)\b/i.test(val)) {
                                                setBatchIsHtml(true);
                                            }
                                        }}
                                        className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-[#ec028b]"
                                    />
                                </div>

                                <div className="flex justify-end gap-3 pt-3 border-t border-gray-800">
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        onClick={() => setShowBatchEmailModal(false)}
                                    >
                                        Cancel
                                    </Button>
                                    <Button type="submit" disabled={batchSending}>
                                        {batchSending ? 'Sending…' : 'Send'}
                                    </Button>
                                </div>
                            </form>
                        )}
                    </div>
                </div>
            )}

            {/* MODAL: Save Smart List */}
            {showSaveListModal && (
                <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-[#0a0a0f] border border-gray-800 rounded-2xl w-full max-w-md p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                            <h3 className="text-base font-black text-white">Save Smart List</h3>
                            <button onClick={() => setShowSaveListModal(false)} className="text-gray-400 hover:text-white">
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>
                        <form onSubmit={handleSaveSmartList} className="space-y-3">
                            <div>
                                <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">
                                    Smart List Name
                                </label>
                                <input
                                    type="text"
                                    required
                                    placeholder="e.g. Salt Lake City Leads with Email"
                                    value={newListName}
                                    onChange={(e) => setNewListName(e.target.value)}
                                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm text-white"
                                />
                            </div>
                            <p className="text-xs text-gray-400">
                                Saves your current {activeFilters.length} active filter{activeFilters.length === 1 ? '' : 's'} to the left sidebar.
                            </p>
                            <div className="flex justify-end gap-3 pt-2">
                                <Button type="button" variant="secondary" onClick={() => setShowSaveListModal(false)}>
                                    Cancel
                                </Button>
                                <Button type="submit">Save</Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* MODAL: Bulk Add Tag */}
            {showTagModal && (
                <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-[#0a0a0f] border border-gray-800 rounded-2xl w-full max-w-md p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                            <h3 className="text-base font-black text-white">
                                Add Tag ({actionTargetPeople.length} people)
                            </h3>
                            <button onClick={() => setShowTagModal(false)} className="text-gray-400 hover:text-white">
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>
                        <form onSubmit={handleBulkApplyTag} className="space-y-3">
                            <input
                                type="text"
                                required
                                placeholder="Type a tag or click one below..."
                                value={tagToApply}
                                onChange={(e) => setTagToApply(e.target.value)}
                                className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-sm text-white"
                            />
                            {customTags.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                    {customTags.map((t) => (
                                        <button
                                            key={t}
                                            type="button"
                                            onClick={() => setTagToApply(t)}
                                            className="text-xs px-2.5 py-1 rounded bg-gray-900 border border-gray-700 text-gray-300 hover:border-[#ec028b] hover:text-white"
                                        >
                                            {t}
                                        </button>
                                    ))}
                                </div>
                            )}
                            <div className="flex justify-end gap-3 pt-2">
                                <Button type="button" variant="secondary" onClick={() => setShowTagModal(false)}>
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

export default PeoplePage;
