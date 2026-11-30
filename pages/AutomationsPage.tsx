import React, { useState, useEffect, useMemo } from 'react';
import PageContainer from '../components/PageContainer';
import Button from '../components/Button';
import {
    AutomationRule,
    AutomationExecutionLog,
    DEFAULT_AUTOMATION_RULES,
    loadCachedAutomations,
    subscribeToAutomations,
    subscribeToAutomationLogs,
    saveAutomationRule,
    deleteAutomationRule,
    executeAutomationRule,
} from '../lib/automationService';
import { loadCachedCrmCustomization, subscribeToCrmCustomization } from '../lib/crmCustomizationService';
import { PROJECT_STAGES_ORDER } from '../types';
import {
    BoltIcon,
    MailIcon,
    ChatBubbleLeftRightIcon,
    TasksIcon,
    PlusIcon,
    ClockIcon,
    Check,
    XIcon,
} from '../components/icons';
import { cn } from '../lib/utils';

// RHIVE Quantum Switch (NO HTML CHECKBOXES)
const QuantumSwitch: React.FC<{ checked: boolean; onChange: () => void; label?: string }> = ({
    checked,
    onChange,
    label,
}) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={onChange}
        className={cn(
            'relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none',
            checked ? 'bg-rhive-pink shadow-[0_0_8px_rgba(236,2,139,0.5)]' : 'bg-gray-800'
        )}
    >
        <span
            className={cn(
                'pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out',
                checked ? 'translate-x-4' : 'translate-x-0'
            )}
        />
    </button>
);

export const AutomationsPage: React.FC = () => {
    const [rules, setRules] = useState<AutomationRule[]>(() => loadCachedAutomations());
    const [logs, setLogs] = useState<AutomationExecutionLog[]>([]);
    const [activeTab, setActiveTab] = useState<'rules' | 'logs'>('rules');
    const [customStages, setCustomStages] = useState<string[]>(() =>
        loadCachedCrmCustomization().customStages.filter(s => s.active).map(s => s.name)
    );

    // Toast / feedback
    const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

    // Create modal
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const [ruleName, setRuleName] = useState('');
    const [ruleDesc, setRuleDesc] = useState('');
    const [triggerStage, setTriggerStage] = useState<string>(PROJECT_STAGES_ORDER[0]);
    const [enableEmail, setEnableEmail] = useState(true);
    const [emailSubject, setEmailSubject] = useState('Update on your RHIVE project — {{client_name}}');
    const [emailBody, setEmailBody] = useState('Hi {{first_name}},\n\nYour project for {{client_name}} has moved to {{stage}}.\n\nCall us anytime at (435) 417-6637.\n\nBest,\nRHIVE Office');
    const [enableSms, setEnableSms] = useState(false);
    const [smsBody, setSmsBody] = useState('Hi {{first_name}}, RHIVE Construction update: {{client_name}} is now in {{stage}}. Call (435) 417-6637 with any questions.');
    const [enableTask, setEnableTask] = useState(true);
    const [taskTitle, setTaskTitle] = useState('Follow up with {{client_name}} ({{stage}})');
    const [taskAssignee, setTaskAssignee] = useState('Kara');
    const [taskPriority, setTaskPriority] = useState<'low' | 'normal' | 'high'>('high');
    const [taskDueDays, setTaskDueDays] = useState<number>(1);

    // Test Run modal
    const [testRule, setTestRule] = useState<AutomationRule | null>(null);
    const [testClientName, setTestClientName] = useState('RHIVE Test Account');
    const [testEmail, setTestEmail] = useState('sheena.l@rhiveconstruction.com');
    const [testPhone, setTestPhone] = useState('');
    const [isRunningTest, setIsRunningTest] = useState(false);

    useEffect(() => {
        const unsubRules = subscribeToAutomations(setRules);
        const unsubLogs = subscribeToAutomationLogs(setLogs);
        const unsubCustom = subscribeToCrmCustomization((cfg) => {
            setCustomStages(cfg.customStages.filter(s => s.active).map(s => s.name));
        });
        return () => {
            unsubRules();
            unsubLogs();
            unsubCustom();
        };
    }, []);

    const allStages = useMemo(() => {
        return Array.from(new Set([...PROJECT_STAGES_ORDER, ...customStages]));
    }, [customStages]);

    const showBanner = (type: 'success' | 'error', message: string) => {
        setFeedback({ type, message });
        setTimeout(() => setFeedback(null), 5000);
    };

    const handleToggleRule = async (rule: AutomationRule) => {
        const updated = { ...rule, enabled: !rule.enabled };
        setRules(prev => prev.map(r => (r.id === rule.id ? updated : r)));
        await saveAutomationRule(updated);
        showBanner('success', `${updated.enabled ? 'Enabled' : 'Paused'} "${rule.name}"`);
    };

    const handleDeleteRule = async (rule: AutomationRule) => {
        setRules(prev => prev.filter(r => r.id !== rule.id));
        await deleteAutomationRule(rule.id);
        showBanner('success', `Deleted automation "${rule.name}"`);
    };

    const handleSeedDefaults = async () => {
        for (const r of DEFAULT_AUTOMATION_RULES) {
            await saveAutomationRule(r);
        }
        setRules(DEFAULT_AUTOMATION_RULES);
        showBanner('success', 'Synced default RHIVE roofing automations to Firestore.');
    };

    const handleCreateRule = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!ruleName.trim()) return;
        const newRule: AutomationRule = {
            id: `auto-${Date.now()}`,
            name: ruleName.trim(),
            description: ruleDesc.trim() || `Automatically runs when stage changes to ${triggerStage}.`,
            enabled: true,
            triggerStage,
            actions: {
                sendEmail: { enabled: enableEmail, subject: emailSubject, body: emailBody },
                sendSms: { enabled: enableSms, body: smsBody },
                createTask: {
                    enabled: enableTask,
                    title: taskTitle,
                    assignedUser: taskAssignee,
                    priority: taskPriority,
                    dueInDays: taskDueDays,
                    category: 'call',
                },
            },
            runCount: 0,
            createdAt: new Date().toISOString(),
        };
        setRules(prev => [newRule, ...prev]);
        await saveAutomationRule(newRule);
        setIsCreateOpen(false);
        setRuleName('');
        setRuleDesc('');
        showBanner('success', `Created automation "${newRule.name}"`);
    };

    const handleExecuteTest = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!testRule) return;
        setIsRunningTest(true);
        try {
            const res = await executeAutomationRule(testRule, {
                clientName: testClientName || 'RHIVE Test Account',
                contactName: testClientName || 'Sheena',
                contactEmail: testEmail.trim() || undefined,
                contactPhone: testPhone.trim() || undefined,
                stage: testRule.triggerStage,
            });
            setTestRule(null);
            showBanner(
                'success',
                `Executed "${testRule.name}": ${res.actionsExecuted.join(' • ') || 'Logged run'}`
            );
        } catch (err: any) {
            showBanner('error', err?.message || 'Test run failed');
        } finally {
            setIsRunningTest(false);
        }
    };

    const activeCount = rules.filter(r => r.enabled).length;
    const totalRuns = rules.reduce((sum, r) => sum + (r.runCount || 0), 0);

    return (
        <PageContainer
            title="Automation Manager"
            subtitle="Stage-triggered emails (Office@RhiveConstruction.com), SMS ((435) 417-6637), and auto-tasks"
        >
            <div className="space-y-6">
                {/* Feedback Banner */}
                {feedback && (
                    <div className={cn(
                        'p-3.5 rounded-lg border text-xs font-mono flex items-center justify-between',
                        feedback.type === 'success'
                            ? 'bg-green-500/10 border-green-500/30 text-green-300'
                            : 'bg-red-500/10 border-red-500/30 text-red-300'
                    )}>
                        <span className="flex items-center gap-2 font-bold">
                            <Check className="w-4 h-4" />
                            {feedback.message}
                        </span>
                        <button onClick={() => setFeedback(null)} className="text-gray-400 hover:text-white">×</button>
                    </div>
                )}

                {/* Top Header Bar & Stats */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="p-4 rounded-xl bg-black/70 border border-gray-800">
                        <p className="text-[10px] font-mono uppercase tracking-widest text-gray-500 font-bold">Active Workflows</p>
                        <p className="text-2xl font-black text-white mt-1">
                            {activeCount} <span className="text-xs font-mono text-gray-500">/ {rules.length} rules</span>
                        </p>
                    </div>
                    <div className="p-4 rounded-xl bg-black/70 border border-gray-800">
                        <p className="text-[10px] font-mono uppercase tracking-widest text-gray-500 font-bold">Automated Runs</p>
                        <p className="text-2xl font-black text-rhive-pink mt-1">{totalRuns}</p>
                    </div>
                    <div className="p-4 rounded-xl bg-black/70 border border-gray-800">
                        <p className="text-[10px] font-mono uppercase tracking-widest text-gray-500 font-bold">Execution Logs</p>
                        <p className="text-2xl font-black text-rhive-gold mt-1">{logs.length}</p>
                    </div>
                </div>

                {/* Controls & Sub-tabs */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-black/60 border border-gray-800">
                    <div className="flex items-center bg-gray-950 border border-gray-800 rounded-lg p-0.5 font-mono text-xs">
                        <button
                            type="button"
                            onClick={() => setActiveTab('rules')}
                            className={cn(
                                'px-3.5 py-1.5 rounded-md font-bold transition-all flex items-center gap-1.5',
                                activeTab === 'rules' ? 'bg-rhive-pink text-white' : 'text-gray-400 hover:text-white'
                            )}
                        >
                            <BoltIcon className="w-3.5 h-3.5" />
                            Workflow Rules ({rules.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('logs')}
                            className={cn(
                                'px-3.5 py-1.5 rounded-md font-bold transition-all flex items-center gap-1.5',
                                activeTab === 'logs' ? 'bg-rhive-pink text-white' : 'text-gray-400 hover:text-white'
                            )}
                        >
                            <ClockIcon className="w-3.5 h-3.5" />
                            Execution History ({logs.length})
                        </button>
                    </div>

                    <div className="flex items-center gap-2">
                        <Button variant="secondary" size="sm" onClick={handleSeedDefaults} className="text-xs font-mono">
                            Sync Defaults
                        </Button>
                        <Button variant="primary" size="sm" onClick={() => setIsCreateOpen(true)} className="flex items-center gap-1.5 text-xs font-mono">
                            <PlusIcon className="w-4 h-4" />
                            New Automation
                        </Button>
                    </div>
                </div>

                {/* TAB 1: WORKFLOW RULES */}
                {activeTab === 'rules' ? (
                    <div className="space-y-3">
                        {rules.map(rule => (
                            <div
                                key={rule.id}
                                className={cn(
                                    'p-5 rounded-xl border transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-4',
                                    rule.enabled
                                        ? 'bg-black/70 border-gray-800 hover:border-rhive-pink/40'
                                        : 'bg-black/40 border-gray-900 opacity-75'
                                )}
                            >
                                <div className="space-y-2 flex-1 min-w-0">
                                    <div className="flex flex-wrap items-center gap-2.5">
                                        <QuantumSwitch
                                            checked={rule.enabled}
                                            onChange={() => handleToggleRule(rule)}
                                            label={`Toggle ${rule.name}`}
                                        />
                                        <h3 className="text-base font-black text-white font-sans">{rule.name}</h3>
                                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rhive-pink/15 text-rhive-pink border border-rhive-pink/30">
                                            When → {rule.triggerStage}
                                        </span>
                                    </div>

                                    <p className="text-xs font-mono text-gray-400">{rule.description}</p>

                                    {/* Action Badges */}
                                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-mono">
                                        {rule.actions.sendEmail?.enabled && (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/30">
                                                <MailIcon className="w-3.5 h-3.5" />
                                                Send Email
                                            </span>
                                        )}
                                        {rule.actions.sendSms?.enabled && (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-green-500/10 text-green-300 border border-green-500/30">
                                                <ChatBubbleLeftRightIcon className="w-3.5 h-3.5" />
                                                Send SMS
                                            </span>
                                        )}
                                        {rule.actions.createTask?.enabled && (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/30">
                                                <TasksIcon className="w-3.5 h-3.5" />
                                                Task → {rule.actions.createTask.assignedUser} (+{rule.actions.createTask.dueInDays}d)
                                            </span>
                                        )}
                                        <span className="text-gray-500 ml-1">
                                            • {rule.runCount || 0} run(s)
                                            {rule.lastRunAt && ` • Last: ${new Date(rule.lastRunAt).toLocaleString()}`}
                                        </span>
                                    </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => setTestRule(rule)}
                                        className="text-xs font-mono"
                                    >
                                        Test Run
                                    </Button>
                                    <button
                                        type="button"
                                        onClick={() => handleDeleteRule(rule)}
                                        className="px-3 py-1.5 rounded-lg bg-gray-900 border border-gray-800 text-xs font-mono font-bold text-gray-400 hover:text-red-400 hover:border-red-500/40"
                                    >
                                        Delete
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    /* TAB 2: LIVE EXECUTION LOGS */
                    <div className="bg-black/70 border border-gray-800 rounded-xl overflow-hidden divide-y divide-gray-800/70">
                        {logs.length === 0 ? (
                            <div className="p-12 text-center text-xs font-mono text-gray-500">
                                No automation runs logged yet. Change a customer stage in Customers Portal or click <strong>Test Run</strong> on any rule!
                            </div>
                        ) : (
                            logs.map(log => (
                                <div key={log.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-mono">
                                    <div className="space-y-1">
                                        <div className="flex items-center gap-2">
                                            <span className="font-sans font-bold text-sm text-white">{log.ruleName}</span>
                                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-green-500/10 text-green-400 border border-green-500/30">
                                                {log.status}
                                            </span>
                                        </div>
                                        <div className="text-gray-400">
                                            Client: <strong className="text-white">{log.clientName}</strong>
                                            {log.recipientEmail && ` (${log.recipientEmail})`} • Stage: <span className="text-rhive-pink">{log.triggerStage}</span>
                                        </div>
                                        <div className="text-[11px] text-gray-300">
                                            {log.actionsExecuted.join(' • ')}
                                        </div>
                                    </div>
                                    <span className="text-[11px] text-gray-500 shrink-0">
                                        {new Date(log.executedAt).toLocaleString()}
                                    </span>
                                </div>
                            ))
                        )}
                    </div>
                )}
            </div>

            {/* ── CREATE AUTOMATION MODAL ─────────────────────────────────────── */}
            {isCreateOpen && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <div className="bg-gray-950 border border-gray-700 rounded-xl w-full max-w-2xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
                        <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                            <h3 className="text-lg font-bold text-white flex items-center gap-2">
                                <BoltIcon className="w-5 h-5 text-rhive-pink" />
                                Create Stage Automation
                            </h3>
                            <button onClick={() => setIsCreateOpen(false)} className="text-gray-400 hover:text-white">
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>

                        <form onSubmit={handleCreateRule} className="space-y-4 font-mono text-xs">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-gray-400 mb-1">Automation Name</label>
                                    <input
                                        type="text"
                                        required
                                        value={ruleName}
                                        onChange={e => setRuleName(e.target.value)}
                                        placeholder="e.g. Estimate Sent Follow-Up"
                                        className="w-full bg-black/70 border border-gray-800 px-3 py-2 text-white rounded-lg"
                                    />
                                </div>
                                <div>
                                    <label className="block text-gray-400 mb-1">Trigger: When Stage Moves To</label>
                                    <select
                                        value={triggerStage}
                                        onChange={e => setTriggerStage(e.target.value)}
                                        className="w-full bg-black/70 border border-gray-800 px-3 py-2 text-white rounded-lg"
                                    >
                                        {allStages.map(st => (
                                            <option key={st} value={st}>{st}</option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            <div>
                                <label className="block text-gray-400 mb-1">Description</label>
                                <input
                                    type="text"
                                    value={ruleDesc}
                                    onChange={e => setRuleDesc(e.target.value)}
                                    placeholder="What does this workflow do?"
                                    className="w-full bg-black/70 border border-gray-800 px-3 py-2 text-white rounded-lg"
                                />
                            </div>

                            {/* Action 1: Email */}
                            <div className="p-3.5 rounded-lg bg-black/50 border border-gray-800 space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <span className="font-bold text-white flex items-center gap-2">
                                        <MailIcon className="w-4 h-4 text-blue-400" />
                                        Action: Send Branded Email (Office@RhiveConstruction.com)
                                    </span>
                                    <QuantumSwitch checked={enableEmail} onChange={() => setEnableEmail(p => !p)} />
                                </div>
                                {enableEmail && (
                                    <div className="space-y-2 pt-1">
                                        <input
                                            type="text"
                                            value={emailSubject}
                                            onChange={e => setEmailSubject(e.target.value)}
                                            placeholder="Subject ({{first_name}}, {{client_name}}, {{stage}})"
                                            className="w-full bg-black/80 border border-gray-800 px-3 py-1.5 text-white rounded"
                                        />
                                        <textarea
                                            rows={3}
                                            value={emailBody}
                                            onChange={e => setEmailBody(e.target.value)}
                                            className="w-full bg-black/80 border border-gray-800 p-2.5 text-white rounded resize-none"
                                        />
                                    </div>
                                )}
                            </div>

                            {/* Action 2: SMS */}
                            <div className="p-3.5 rounded-lg bg-black/50 border border-gray-800 space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <span className="font-bold text-white flex items-center gap-2">
                                        <ChatBubbleLeftRightIcon className="w-4 h-4 text-green-400" />
                                        Action: Send SMS via (435) 417-6637
                                    </span>
                                    <QuantumSwitch checked={enableSms} onChange={() => setEnableSms(p => !p)} />
                                </div>
                                {enableSms && (
                                    <textarea
                                        rows={2}
                                        value={smsBody}
                                        onChange={e => setSmsBody(e.target.value)}
                                        className="w-full bg-black/80 border border-gray-800 p-2.5 text-white rounded resize-none"
                                    />
                                )}
                            </div>

                            {/* Action 3: Auto-Task */}
                            <div className="p-3.5 rounded-lg bg-black/50 border border-gray-800 space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <span className="font-bold text-white flex items-center gap-2">
                                        <TasksIcon className="w-4 h-4 text-amber-400" />
                                        Action: Auto-Create CRM Task
                                    </span>
                                    <QuantumSwitch checked={enableTask} onChange={() => setEnableTask(p => !p)} />
                                </div>
                                {enableTask && (
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                                        <input
                                            type="text"
                                            value={taskTitle}
                                            onChange={e => setTaskTitle(e.target.value)}
                                            placeholder="Task title..."
                                            className="sm:col-span-3 bg-black/80 border border-gray-800 px-3 py-1.5 text-white rounded"
                                        />
                                        <select
                                            value={taskAssignee}
                                            onChange={e => setTaskAssignee(e.target.value)}
                                            className="bg-black/80 border border-gray-800 px-2.5 py-1.5 text-white rounded"
                                        >
                                            <option value="Kara">Kara</option>
                                            <option value="Chad Evenhuis">Chad Evenhuis</option>
                                            <option value="Victor">Victor</option>
                                        </select>
                                        <select
                                            value={taskPriority}
                                            onChange={e => setTaskPriority(e.target.value as any)}
                                            className="bg-black/80 border border-gray-800 px-2.5 py-1.5 text-white rounded"
                                        >
                                            <option value="high">High Priority</option>
                                            <option value="normal">Normal Priority</option>
                                            <option value="low">Low Priority</option>
                                        </select>
                                        <input
                                            type="number"
                                            min={0}
                                            value={taskDueDays}
                                            onChange={e => setTaskDueDays(Number(e.target.value))}
                                            placeholder="Due in days"
                                            className="bg-black/80 border border-gray-800 px-2.5 py-1.5 text-white rounded"
                                        />
                                    </div>
                                )}
                            </div>

                            <div className="flex justify-end gap-2 pt-3 border-t border-gray-800">
                                <Button type="button" variant="secondary" size="sm" onClick={() => setIsCreateOpen(false)}>
                                    Cancel
                                </Button>
                                <Button type="submit" variant="primary" size="sm">
                                    Save
                                </Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ── TEST RUN MODAL ──────────────────────────────────────────────── */}
            {testRule && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <div className="bg-gray-950 border border-gray-700 rounded-xl w-full max-w-md p-6 shadow-2xl space-y-4">
                        <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                            <h3 className="text-base font-bold text-white">Test Run: {testRule.name}</h3>
                            <button onClick={() => setTestRule(null)} className="text-gray-400 hover:text-white">
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>

                        <form onSubmit={handleExecuteTest} className="space-y-3 font-mono text-xs">
                            <div>
                                <label className="block text-gray-400 mb-1">Test Client / Account Name</label>
                                <input
                                    type="text"
                                    required
                                    value={testClientName}
                                    onChange={e => setTestClientName(e.target.value)}
                                    className="w-full bg-black/70 border border-gray-800 px-3 py-2 text-white rounded"
                                />
                            </div>
                            <div>
                                <label className="block text-gray-400 mb-1">Test Recipient Email</label>
                                <input
                                    type="email"
                                    value={testEmail}
                                    onChange={e => setTestEmail(e.target.value)}
                                    placeholder="sheena.l@rhiveconstruction.com"
                                    className="w-full bg-black/70 border border-gray-800 px-3 py-2 text-white rounded"
                                />
                            </div>
                            <div>
                                <label className="block text-gray-400 mb-1">Test Phone (optional, for SMS rules)</label>
                                <input
                                    type="tel"
                                    value={testPhone}
                                    onChange={e => setTestPhone(e.target.value)}
                                    placeholder="(801) 555-0192"
                                    className="w-full bg-black/70 border border-gray-800 px-3 py-2 text-white rounded"
                                />
                            </div>

                            <div className="flex justify-end gap-2 pt-3 border-t border-gray-800">
                                <Button type="button" variant="secondary" size="sm" onClick={() => setTestRule(null)}>
                                    Cancel
                                </Button>
                                <Button type="submit" variant="primary" size="sm" disabled={isRunningTest}>
                                    {isRunningTest ? 'Sending...' : 'Send'}
                                </Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </PageContainer>
    );
};

export default AutomationsPage;
