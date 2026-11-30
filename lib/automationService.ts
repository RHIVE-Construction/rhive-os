import { db } from './firebase';
import {
    collection,
    doc,
    onSnapshot,
    setDoc,
    deleteDoc,
    addDoc,
    orderBy,
    query,
    limit,
} from 'firebase/firestore';
import { crmInboxService } from './firebaseService';

export interface AutomationRule {
    id: string;
    name: string;
    description: string;
    enabled: boolean;
    triggerStage: string; // e.g. 'Stage 1: LEAD (Intake)', 'Stage 3: QUOTE (Pricing Options)'
    actions: {
        sendEmail?: {
            enabled: boolean;
            subject: string;
            body: string;
        };
        sendSms?: {
            enabled: boolean;
            body: string;
        };
        createTask?: {
            enabled: boolean;
            title: string;
            assignedUser: string;
            priority: 'low' | 'normal' | 'high';
            dueInDays: number;
            category: 'call' | 'material_order' | 'inspection' | 'install' | 'general';
        };
    };
    runCount: number;
    lastRunAt?: string;
    createdAt: string;
}

export interface AutomationExecutionLog {
    id: string;
    ruleId: string;
    ruleName: string;
    triggerStage: string;
    clientName: string;
    recipientEmail?: string;
    actionsExecuted: string[];
    status: 'success' | 'partial' | 'failed';
    executedAt: string;
}

const RULES_COLLECTION = 'crm_automations';
const LOGS_COLLECTION = 'automation_logs';
const RULES_STORAGE_KEY = 'rhive_crm_automations_v1';

export const DEFAULT_AUTOMATION_RULES: AutomationRule[] = [
    {
        id: 'auto-lead-welcome',
        name: 'New Lead Instant Welcome',
        description: 'Sends a branded RHIVE welcome email and creates an immediate 1-hour intake call task.',
        enabled: true,
        triggerStage: 'Stage 1: LEAD (Intake)',
        actions: {
            sendEmail: {
                enabled: true,
                subject: 'Welcome to RHIVE Construction — Next Steps for {{client_name}}',
                body: `Hi {{first_name}},\n\nThank you for reaching out to RHIVE Construction! Our engineering & estimating team has received your project request for {{client_name}}.\n\nA senior specialist will reach out shortly to confirm your complimentary roof assessment window. You can also reach our live office line anytime at (435) 417-6637.\n\nBest regards,\nRHIVE Office\nOffice@RhiveConstruction.com`,
            },
            sendSms: { enabled: false, body: '' },
            createTask: {
                enabled: true,
                title: 'Call {{client_name}} — New Lead Intake Follow-Up',
                assignedUser: 'Kara',
                priority: 'high',
                dueInDays: 0,
                category: 'call',
            },
        },
        runCount: 0,
        createdAt: new Date().toISOString(),
    },
    {
        id: 'auto-quote-followup',
        name: 'Quote 48-Hour Follow-Up',
        description: 'Creates a high-priority follow-up task and queues a proposal check-in email when a quote is active.',
        enabled: true,
        triggerStage: 'Stage 3: QUOTE (Pricing Options)',
        actions: {
            sendEmail: {
                enabled: true,
                subject: 'Checking in on your RHIVE Roofing Quote — {{client_name}}',
                body: `Hi {{first_name}},\n\nJust checking in to make sure you had a chance to review the custom roofing options prepared for {{client_name}}.\n\nIf you have any questions about materials, warranty coverage, or our 50/40/10 milestone schedule, reply directly to this email or call (435) 417-6637.\n\nWarmly,\nKara | RHIVE Construction`,
            },
            sendSms: { enabled: false, body: '' },
            createTask: {
                enabled: true,
                title: '48-Hr Quote Follow-Up Call — {{client_name}}',
                assignedUser: 'Kara',
                priority: 'high',
                dueInDays: 2,
                category: 'call',
            },
        },
        runCount: 0,
        createdAt: new Date().toISOString(),
    },
    {
        id: 'auto-sign-handoff',
        name: 'Signed Agreement → Production Handoff',
        description: 'Alerts Field Operations to order materials and verify permits once a contract is signed.',
        enabled: true,
        triggerStage: 'Stage 4: SIGN & VERIFY (Agreement)',
        actions: {
            sendEmail: { enabled: false, subject: '', body: '' },
            sendSms: { enabled: false, body: '' },
            createTask: {
                enabled: true,
                title: 'Order Materials & Schedule Permits — {{client_name}}',
                assignedUser: 'Chad Evenhuis',
                priority: 'high',
                dueInDays: 1,
                category: 'material_order',
            },
        },
        runCount: 0,
        createdAt: new Date().toISOString(),
    },
    {
        id: 'auto-install-alert',
        name: 'Install Day Crew Arrival Notice',
        description: 'Sends an automated arrival notice via email & SMS when a job enters Install.',
        enabled: false,
        triggerStage: 'Stage 7: INSTALL (In Progress)',
        actions: {
            sendEmail: {
                enabled: true,
                subject: 'Your RHIVE Crew Is Scheduled — {{client_name}}',
                body: `Hi {{first_name}},\n\nExciting news! Your RHIVE certified roofing crew is scheduled for installation at {{client_name}}.\n\nPlease ensure driveway access is clear for material staging. Call (435) 417-6637 anytime if you need anything during the install.\n\nBest,\nRHIVE Field Operations`,
            },
            sendSms: {
                enabled: true,
                body: 'Hi {{first_name}}, this is RHIVE Construction! Your roofing crew is scheduled for {{client_name}}. Reply here or call (435) 417-6637 with any questions.',
            },
            createTask: {
                enabled: true,
                title: 'Confirm Crew Arrival & Site Protection — {{client_name}}',
                assignedUser: 'Chad Evenhuis',
                priority: 'normal',
                dueInDays: 0,
                category: 'install',
            },
        },
        runCount: 0,
        createdAt: new Date().toISOString(),
    },
    {
        id: 'auto-completed-referral',
        name: 'Completed Job → Thank You & $250 Referral',
        description: 'Sends a post-completion thank-you email with the $250 Referral Reward and schedules a warranty check.',
        enabled: true,
        triggerStage: 'Stage 10: COMPLETED (Paid)',
        actions: {
            sendEmail: {
                enabled: true,
                subject: 'Thank You from RHIVE Construction + $250 Referral Reward',
                body: `Hi {{first_name}},\n\nThank you for trusting RHIVE Construction with {{client_name}}! We hope you love your new roof.\n\nRemember: every neighbor or colleague you refer who books a qualifying roof replacement earns you a $250 reward and saves them $500. Just have them mention your name at (435) 417-6637.\n\nBest regards,\nThe RHIVE Construction Team`,
            },
            sendSms: { enabled: false, body: '' },
            createTask: {
                enabled: true,
                title: '6-Month Complimentary Warranty Check — {{client_name}}',
                assignedUser: 'Kara',
                priority: 'low',
                dueInDays: 180,
                category: 'inspection',
            },
        },
        runCount: 0,
        createdAt: new Date().toISOString(),
    },
];

export const loadCachedAutomations = (): AutomationRule[] => {
    try {
        const raw = localStorage.getItem(RULES_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
    } catch { /* ignore */ }
    return DEFAULT_AUTOMATION_RULES;
};

export const subscribeToAutomations = (callback: (rules: AutomationRule[]) => void): (() => void) => {
    try {
        return onSnapshot(
            collection(db, RULES_COLLECTION),
            (snap) => {
                if (snap.empty) {
                    callback(loadCachedAutomations());
                    return;
                }
                const rules = snap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<AutomationRule, 'id'>) }));
                try { localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(rules)); } catch { /* ignore */ }
                callback(rules);
            },
            (err) => {
                console.warn('[automationService.subscribeToAutomations] Snapshot error:', err);
                callback(loadCachedAutomations());
            }
        );
    } catch {
        callback(loadCachedAutomations());
        return () => {};
    }
};

export const subscribeToAutomationLogs = (callback: (logs: AutomationExecutionLog[]) => void): (() => void) => {
    try {
        const q = query(collection(db, LOGS_COLLECTION), orderBy('executedAt', 'desc'), limit(40));
        return onSnapshot(
            q,
            (snap) => {
                const logs = snap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<AutomationExecutionLog, 'id'>) }));
                callback(logs);
            },
            (err) => console.warn('[automationService.subscribeToAutomationLogs] Error:', err)
        );
    } catch {
        return () => {};
    }
};

export const saveAutomationRule = async (rule: AutomationRule): Promise<{ success: boolean; error?: string }> => {
    try {
        await setDoc(doc(db, RULES_COLLECTION, rule.id), rule, { merge: true });
        return { success: true };
    } catch (err: any) {
        return { success: false, error: err?.message };
    }
};

export const deleteAutomationRule = async (ruleId: string): Promise<{ success: boolean; error?: string }> => {
    try {
        await deleteDoc(doc(db, RULES_COLLECTION, ruleId));
        return { success: true };
    } catch (err: any) {
        return { success: false, error: err?.message };
    }
};

const replaceTokens = (template: string, vars: { firstName: string; clientName: string; stage: string }) =>
    (template || '')
        .replace(/\{\{first_name\}\}/gi, vars.firstName)
        .replace(/\{\{client_name\}\}/gi, vars.clientName)
        .replace(/\{\{stage\}\}/gi, vars.stage);

/**
 * Execute a single automation rule (used both by live stage transitions AND manual Test Run).
 */
export const executeAutomationRule = async (
    rule: AutomationRule,
    ctx: {
        clientName: string;
        contactName?: string;
        contactEmail?: string;
        contactPhone?: string;
        clientId?: string;
        stage?: string;
    }
): Promise<{ success: boolean; actionsExecuted: string[]; error?: string }> => {
    const firstName = (ctx.contactName || ctx.clientName || 'Valued Client').split(' ')[0];
    const vars = {
        firstName,
        clientName: ctx.clientName || 'Valued Client',
        stage: ctx.stage || rule.triggerStage,
    };

    const actionsExecuted: string[] = [];

    // 1. Send Email via live mail_outbox + mirror to Sent
    if (rule.actions.sendEmail?.enabled && ctx.contactEmail) {
        const subject = replaceTokens(rule.actions.sendEmail.subject, vars);
        const body = replaceTokens(rule.actions.sendEmail.body, vars);
        const mailRes = await crmInboxService.sendBatchCampaign({
            campaignName: `[Automation] ${rule.name}`,
            subject,
            body,
            isHtml: false,
            recipients: [
                {
                    name: ctx.contactName || ctx.clientName,
                    email: ctx.contactEmail,
                    client_id: ctx.clientId,
                    client_name: ctx.clientName,
                    stage: vars.stage,
                },
            ],
            senderName: 'RHIVE Automation',
            senderEmail: 'Office@RhiveConstruction.com',
        });
        if (mailRes.success) {
            actionsExecuted.push(`Email queued to ${ctx.contactEmail}`);
        }
    }

    // 2. Send SMS via (435) 417-6637
    if (rule.actions.sendSms?.enabled && ctx.contactPhone) {
        const smsBody = replaceTokens(rule.actions.sendSms.body, vars);
        await crmInboxService.sendMessage({
            channel: 'text',
            recipientPhone: ctx.contactPhone,
            recipientName: ctx.contactName || ctx.clientName,
            messageBody: smsBody,
            senderName: 'RHIVE Automation',
            clientId: ctx.clientId,
            clientName: ctx.clientName,
        });
        actionsExecuted.push(`SMS sent to ${ctx.contactPhone}`);
    }

    // 3. Create Task in Firestore `crm_tasks` + localStorage `rhive_crm_tasks`
    if (rule.actions.createTask?.enabled) {
        const dueDate = new Date();
        dueDate.setDate(dueDate.getDate() + (Number(rule.actions.createTask.dueInDays) || 0));
        const taskTitle = replaceTokens(rule.actions.createTask.title, vars);
        const newTask = {
            id: `TSK-AUTO-${Date.now()}`,
            title: taskTitle,
            category: rule.actions.createTask.category || 'general',
            client_id: ctx.clientId || null,
            client_name: ctx.clientName,
            contact_name: ctx.contactName || ctx.clientName,
            contact_phone: ctx.contactPhone || '',
            contact_email: ctx.contactEmail || '',
            assigned_user: rule.actions.createTask.assignedUser || 'Kara',
            due_date: dueDate.toISOString().split('T')[0],
            due_time: 'All day',
            completed: false,
            priority: rule.actions.createTask.priority || 'normal',
            notes: `Auto-created by RHIVE Automation: "${rule.name}"`,
            created_at: new Date().toISOString(),
        };

        try {
            await addDoc(collection(db, 'crm_tasks'), newTask);
        } catch { /* best-effort */ }

        try {
            const raw = localStorage.getItem('rhive_crm_tasks');
            const existing = raw ? JSON.parse(raw) : [];
            if (Array.isArray(existing)) {
                localStorage.setItem('rhive_crm_tasks', JSON.stringify([newTask, ...existing]));
            }
        } catch { /* ignore */ }

        actionsExecuted.push(`Task created for ${newTask.assigned_user}`);
    }

    // 4. Update runCount + write audit log
    const executedAt = new Date().toISOString();
    try {
        await setDoc(
            doc(db, RULES_COLLECTION, rule.id),
            { ...rule, runCount: (rule.runCount || 0) + 1, lastRunAt: executedAt },
            { merge: true }
        );
        await addDoc(collection(db, LOGS_COLLECTION), {
            ruleId: rule.id,
            ruleName: rule.name,
            triggerStage: vars.stage,
            clientName: ctx.clientName,
            recipientEmail: ctx.contactEmail || null,
            actionsExecuted: actionsExecuted.length > 0 ? actionsExecuted : ['No matching contact channels (task/email skipped)'],
            status: actionsExecuted.length > 0 ? 'success' : 'partial',
            executedAt,
        });
    } catch (err) {
        console.warn('[automationService.executeAutomationRule] Log write warning:', err);
    }

    return { success: true, actionsExecuted };
};

/**
 * Fires all enabled automation rules matching `newStage` (non-blocking).
 */
export const triggerStageAutomations = async (ctx: {
    newStage: string;
    clientName: string;
    contactName?: string;
    contactEmail?: string;
    contactPhone?: string;
    clientId?: string;
}) => {
    const rules = loadCachedAutomations();
    const normNew = ctx.newStage.toLowerCase().trim();
    const newPrefix = normNew.split(':')[0].trim();
    const matching = rules.filter((r) => {
        if (!r.enabled) return false;
        const normTrig = r.triggerStage.toLowerCase().trim();
        const trigPrefix = normTrig.split(':')[0].trim();
        return normNew === normTrig || (newPrefix.length > 0 && newPrefix === trigPrefix);
    });

    for (const rule of matching) {
        await executeAutomationRule(rule, { ...ctx, stage: ctx.newStage }).catch((e) =>
            console.warn('[triggerStageAutomations] Error running rule:', rule.name, e)
        );
    }
    return matching.length;
};
