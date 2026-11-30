import { auth, db, storage } from './firebase';
import {
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    signOut,
    onAuthStateChanged,
    sendPasswordResetEmail,
    confirmPasswordReset as firebaseConfirmPasswordReset,
    verifyPasswordResetCode,
    User,
    UserCredential
} from 'firebase/auth';
import {
    collection,
    addDoc,
    getDocs,
    getDocsFromServer,
    doc,
    getDoc,
    setDoc,
    updateDoc,
    deleteDoc,
    query,
    where,
    orderBy,
    limit,
    DocumentData,
    onSnapshot,
    writeBatch
} from 'firebase/firestore';
import {
    ref,
    uploadBytes,
    getDownloadURL,
    deleteObject
} from 'firebase/storage';
import { ProjectInput } from './sharedProjectTypes';
import { hashPassword } from './utils';
import { session } from './session';

// Helper to map Firestore docs to data with ID
// Note: Firestore automatically creates collections when you add documents to them.
const mapDoc = (doc: any) => ({ id: doc.id, ...doc.data() });

// ============================================
// AUTH SERVICES
// ============================================

export const authService = {
    signUp: (email: string, password: string) => createUserWithEmailAndPassword(auth, email, password),
    signIn: (email: string, password: string) => signInWithEmailAndPassword(auth, email, password),
    signOut: () => signOut(auth),
    onAuthStateChanged: (callback: (user: User | null) => void) => onAuthStateChanged(auth, callback),
    getCurrentUser: () => auth.currentUser,

    /**
     * Sends a secure password reset email via Firebase Auth.
     * The link is time-limited (1 hour by default) and single-use.
     * With handleCodeInApp: true, the link routes back to this app's
     * /reset-password page where the user sets their new password.
     * SECURITY: Always resolves successfully to prevent email enumeration.
     */
    sendPasswordReset: async (email: string): Promise<{ success: boolean; error?: string }> => {
        try {
            const normalized = email.toLowerCase().trim();
            await sendPasswordResetEmail(auth, normalized, {
                // Route back to the in-app password reset page
                url: `${window.location.origin}/?mode=resetPassword`,
                handleCodeInApp: true,
            });
            return { success: true };
        } catch (error: any) {
            // Swallow enumeration errors — do NOT reveal if email exists
            if (error.code === 'auth/user-not-found' || error.code === 'auth/invalid-email') {
                return { success: true };
            }
            console.error('[sendPasswordReset] Unexpected error:', error.code, error.message);
            return { success: false, error: 'Unable to send reset email. Please try again later.' };
        }
    },

    /**
     * Verifies that a password reset oobCode (from the email link) is valid
     * and returns the email address it belongs to.
     */
    verifyResetCode: async (oobCode: string): Promise<{ success: boolean; email?: string; error?: string }> => {
        try {
            const email = await verifyPasswordResetCode(auth, oobCode);
            return { success: true, email };
        } catch (error: any) {
            console.error('[verifyResetCode] Error:', error.code, error.message);
            return { success: false, error: 'This reset link is invalid or has expired. Please request a new one.' };
        }
    },

    /**
     * Completes the password reset by applying the new password using the oobCode.
     */
    confirmPasswordReset: async (oobCode: string, newPassword: string): Promise<{ success: boolean; error?: string }> => {
        try {
            await firebaseConfirmPasswordReset(auth, oobCode, newPassword);
            return { success: true };
        } catch (error: any) {
            console.error('[confirmPasswordReset] Error:', error.code, error.message);
            if (error.code === 'auth/expired-action-code') {
                return { success: false, error: 'This reset link has expired. Please request a new one.' };
            }
            if (error.code === 'auth/invalid-action-code') {
                return { success: false, error: 'This reset link is invalid or has already been used.' };
            }
            if (error.code === 'auth/weak-password') {
                return { success: false, error: 'Password must be at least 6 characters.' };
            }
            return { success: false, error: 'Failed to reset password. Please try again.' };
        }
    },
};

// ============================================
// FIRESTORE PASSWORD RESET SERVICE
// For users stored in Firestore (not Firebase Auth).
// Flow: email lookup → token stored in Firestore → email sent via EmailJS
//       → user clicks link → token verified → password_hash updated in Firestore
// ============================================

const RESET_TOKEN_EXPIRY_MS = 60 * 60 * 1000; // 1 hour

export const passwordResetService = {
    /**
     * Step 1: Request a password reset.
     * Looks up the user in Firestore, generates a secure token,
     * stores it in the `passwordResets` collection, then sends the email.
     * SECURITY: Always returns success to prevent email enumeration.
     */
    requestReset: async (email: string): Promise<{ success: boolean; error?: string }> => {
        try {
            const normalized = email.toLowerCase().trim();

            // Look up user in Firestore
            const usersRef = collection(db, 'users');
            const q = query(usersRef, where('email', '==', normalized), limit(1));
            const snapshot = await getDocs(q);

            if (snapshot.empty) {
                // Don't reveal user doesn't exist — silently succeed
                console.warn('[passwordResetService] No user found for email (enumeration guard)');
                return { success: true };
            }

            const userDoc = snapshot.docs[0];
            const userId = userDoc.id;
            const userName = userDoc.data().name || 'RHIVE User';

            // Generate a cryptographically secure token
            const tokenBytes = new Uint8Array(32);
            crypto.getRandomValues(tokenBytes);
            const token = Array.from(tokenBytes).map(b => b.toString(16).padStart(2, '0')).join('');

            // Store the token in Firestore with expiry
            const expiresAt = new Date(Date.now() + RESET_TOKEN_EXPIRY_MS).toISOString();
            await setDoc(doc(db, 'passwordResets', token), {
                userId,
                email: normalized,
                expiresAt,
                used: false,
                createdAt: new Date().toISOString(),
            });

            // Build the reset URL
            const resetUrl = `${window.location.origin}/?mode=firestoreReset&token=${token}`;

            // Capture requester IP (best-effort, silent on failure)
            let clientIp: string | undefined;
            try {
                const ipRes = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(3000) });
                const ipJson = await ipRes.json();
                clientIp = ipJson.ip;
            } catch {
                // silent — IP capture is best-effort
            }

            // Send via RHIVE email system
            const { emailService } = await import('./emailService');
            await emailService.sendPasswordReset(normalized, token, clientIp);

            return { success: true };
        } catch (error: any) {
            console.error('[passwordResetService.requestReset] Error:', error);
            return { success: false, error: 'Unable to send reset email. Please try again later.' };
        }
    },

    /**
     * Step 2: Verify a reset token from the URL.
     * Returns the email address if valid, or an error if expired/used/invalid.
     */
    verifyToken: async (token: string): Promise<{ success: boolean; email?: string; userId?: string; error?: string }> => {
        try {
            if (!token) return { success: false, error: 'Invalid reset link.' };

            const tokenDocRef = doc(db, 'passwordResets', token);
            const tokenSnap = await getDoc(tokenDocRef);

            if (!tokenSnap.exists()) {
                return { success: false, error: 'This reset link is invalid or has already been used.' };
            }

            const data = tokenSnap.data();

            if (data.used) {
                return { success: false, error: 'This reset link has already been used. Please request a new one.' };
            }

            if (new Date() > new Date(data.expiresAt)) {
                return { success: false, error: 'This reset link has expired. Links are valid for 1 hour.' };
            }

            return { success: true, email: data.email, userId: data.userId };
        } catch (error: any) {
            console.error('[passwordResetService.verifyToken] Error:', error);
            return { success: false, error: 'Unable to verify reset link. Please try again.' };
        }
    },

    /**
     * Step 3: Apply the new password.
     * Hashes the new password and updates password_hash in the users collection.
     * Marks the reset token as used so it cannot be replayed.
     */
    applyNewPassword: async (token: string, newPassword: string): Promise<{ success: boolean; error?: string }> => {
        try {
            // Re-verify token before applying
            const verification = await passwordResetService.verifyToken(token);
            if (!verification.success || !verification.userId) {
                return { success: false, error: verification.error };
            }

            const { hashPassword } = await import('./utils');
            const newHash = await hashPassword(newPassword);

            // Update password_hash in the users collection
            const userRef = doc(db, 'users', verification.userId);
            await updateDoc(userRef, {
                password_hash: newHash,
                updated_at: new Date().toISOString(),
            });

            // Mark the token as used (single-use enforcement)
            const tokenRef = doc(db, 'passwordResets', token);
            await updateDoc(tokenRef, { used: true, usedAt: new Date().toISOString() });

            return { success: true };
        } catch (error: any) {
            console.error('[passwordResetService.applyNewPassword] Error:', error);
            return { success: false, error: 'Failed to update password. Please try again.' };
        }
    },
};


export const firestoreService = {
    // This function automatically creates the collection if it doesn't exist
    addDocument: async (collectionName: string, data: DocumentData) => {
        try {
            // Firestore fails on undefined fields, serialize to strip undefined
            const cleanData = JSON.parse(JSON.stringify(data));
            // Adding a document implicitly 'creates' the collection
            const docRef = await addDoc(collection(db, collectionName), {
                ...cleanData,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            });
            return { success: true, id: docRef.id, data: { id: docRef.id, ...cleanData } };
        } catch (error: any) {
            console.error(`Error adding to ${collectionName}:`, error);
            return { success: false, error: error.message };
        }
    },

    getAllDocuments: async (collectionName: string, sortField = 'created_at') => {
        try {
            const q = query(collection(db, collectionName), orderBy(sortField, 'desc'));
            const querySnapshot = await getDocs(q);
            const data = querySnapshot.docs.map(mapDoc);
            return { success: true, data };
        } catch (error: any) {
            // If collection doesn't exist, it returns empty array, which is fine
            console.error(`Error getting ${collectionName}:`, error);
            return { success: false, error: error.message };
        }
    },

    subscribeToDocuments: (collectionName: string, callback: (data: any[]) => void, sortField = 'created_at') => {
        // Use simple collection listener (no orderBy = no index required)
        return onSnapshot(
            collection(db, collectionName),
            (snapshot) => {
                const data = snapshot.docs
                    .map(mapDoc)
                    .sort((a, b) => {
                        const aVal = a[sortField] || '';
                        const bVal = b[sortField] || '';
                        return bVal > aVal ? 1 : bVal < aVal ? -1 : 0;
                    });
                callback(data);
            },
            (error) => {
                console.error(`🔥 Firestore [${collectionName}] error:`, error.code, error.message);
                callback([]);
            }
        );
    },

    getDocument: async (collectionName: string, id: string) => {
        try {
            const docRef = doc(db, collectionName, id);
            const docSnap = await getDoc(docRef);
            if (docSnap.exists()) {
                return { success: true, data: mapDoc(docSnap) };
            }
            return { success: false, error: 'Document not found' };
        } catch (error: any) {
            console.error(`Error getting ${collectionName} ${id}:`, error);
            return { success: false, error: error.message };
        }
    },

    updateDocument: async (collectionName: string, id: string, data: any) => {
        try {
            const cleanData = JSON.parse(JSON.stringify(data));
            // Pull current user from session for audit trail (System Rules §7.3)
            const actor = session.read();
            const auditFields = {
                updated_at: new Date().toISOString(),
                modified_at: new Date().toISOString(),
                modified_by: actor?.name || 'Unknown',
                modified_by_id: actor?.id || 'unknown',
            };
            const docRef = doc(db, collectionName, id);
            await updateDoc(docRef, { ...cleanData, ...auditFields });
            return { success: true, data: { id, ...cleanData, ...auditFields } };
        } catch (error: any) {
            console.error(`Error updating ${collectionName} ${id}:`, error);
            return { success: false, error: error.message };
        }
    },

    /**
     * Soft-delete: marks a document as deleted without removing it from Firestore.
     * Writes deleted:true, status:'trashed', plus deletion audit fields.
     * Per System Rules §7 — must be used instead of deleteDocument for pipeline records.
     */
    softDeleteDocument: async (
        collectionName: string,
        id: string,
        meta?: { deletion_reason?: string; deleted_by?: string }
    ) => {
        try {
            const actor = session.read();
            const now = new Date().toISOString();
            const docRef = doc(db, collectionName, id);
            await updateDoc(docRef, {
                deleted: true,
                status: 'trashed',
                deleted_at: now,
                deleted_by: meta?.deleted_by || actor?.name || 'unknown',
                deleted_by_id: actor?.id || 'unknown',
                deletion_reason: meta?.deletion_reason || '',
                updated_at: now,
            });
            return { success: true };
        } catch (error: any) {
            console.error(`Error soft-deleting ${collectionName} ${id}:`, error);
            return { success: false, error: error.message };
        }
    },

    /**
     * Restore: clears the deleted flag on a soft-deleted document.
     * Writes restored_at and restored_by audit fields.
     */
    restoreDocument: async (collectionName: string, id: string) => {
        try {
            const actor = session.read();
            const now = new Date().toISOString();
            const docRef = doc(db, collectionName, id);
            await updateDoc(docRef, {
                deleted: false,
                status: 'active',
                restored_at: now,
                restored_by: actor?.name || 'unknown',
                restored_by_id: actor?.id || 'unknown',
                updated_at: now,
            });
            return { success: true };
        } catch (error: any) {
            console.error(`Error restoring ${collectionName} ${id}:`, error);
            return { success: false, error: error.message };
        }
    },

    deleteDocument: async (collectionName: string, id: string) => {
        try {
            await deleteDoc(doc(db, collectionName, id));
            return { success: true };
        } catch (error: any) {
            console.error(`Error deleting ${collectionName} ${id}:`, error);
            return { success: false, error: error.message };
        }
    },


    /**
     * Bulk soft-delete multiple documents across one or more collections.
     * Uses writeBatch for atomicity — all updates succeed or none do.
     */
    bulkSoftDelete: async (
        items: Array<{
            collectionName: string;
            id: string;
            metadata?: { deleted_by?: string; deletion_reason?: string };
        }>
    ): Promise<{ success: boolean; count: number; error?: string }> => {
        try {
            const actor = session.read();
            const batch = writeBatch(db);
            const now = new Date().toISOString();
            items.forEach(({ collectionName, id, metadata = {} }) => {
                const docRef = doc(db, collectionName, id);
                batch.update(docRef, {
                    deleted: true,
                    status: 'trashed',
                    deleted_at: now,
                    deleted_by: metadata.deleted_by || actor?.name || 'unknown',
                    deleted_by_id: actor?.id || 'unknown',
                    deletion_reason: metadata.deletion_reason || '',
                    updated_at: now,
                });
            });
            await batch.commit();
            return { success: true, count: items.length };
        } catch (error: any) {
            return { success: false, count: 0, error: error.message };
        }
    },

    /**
     * Auto-expire trashed records older than `daysThreshold` days.
     * Hard-deletes them permanently from Firestore via writeBatch.
     * Returns the list of permanently deleted records for logging.
     */
    autoExpireTrash: async (
        collectionNames: string[],
        daysThreshold = 90
    ): Promise<Array<{ id: string; collection: string; name: string }>> => {
        const expired: Array<{ id: string; collection: string; name: string }> = [];
        const cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - daysThreshold);
        const cutoffISO = cutoff.toISOString();

        try {
            const batch = writeBatch(db);
            for (const collectionName of collectionNames) {
                const snap = await getDocs(collection(db, collectionName));
                snap.docs.forEach(d => {
                    const data = d.data();
                    if (
                        data.deleted === true &&
                        data.deleted_at &&
                        data.deleted_at < cutoffISO
                    ) {
                        batch.delete(doc(db, collectionName, d.id));
                        expired.push({
                            id: d.id,
                            collection: collectionName,
                            name:
                                data.name ||
                                (data.firstName && data.lastName
                                    ? `${data.firstName} ${data.lastName}`
                                    : null) ||
                                data.Deal_Name ||
                                'Unnamed Record',
                        });
                    }
                });
            }
            if (expired.length > 0) await batch.commit();
        } catch (_e) {
            // Silently fail — auto-expiry is best-effort
        }
        return expired;
    },


    createBatch: async (collectionName: string, dataArray: any[]) => {
        try {
            const batch = writeBatch(db);
            const colRef = collection(db, collectionName);
            dataArray.forEach(data => {
                const cleanData = JSON.parse(JSON.stringify(data));
                const newDocRef = doc(colRef);
                batch.set(newDocRef, {
                    ...cleanData,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                });
            });
            await batch.commit();
            return { success: true, count: dataArray.length };
        } catch (error: any) {
            console.error(`Error in batch create for ${collectionName}:`, error);
            return { success: false, error: error.message };
        }
    }
};

// ============================================
// DOMAIN SERVICES
// ============================================

// Helper to normalize a Firestore 'deals' document to the common project shape
const normalizeDeal = (deal: any): any => ({
    ...deal,
    _source: 'deals',
    // Support both Zoho-style (Deal_Name / Stage) and internal snake_case fields
    name: deal.name || deal.Deal_Name || deal.deal_name || 'Unnamed Deal',
    current_stage: deal.current_stage || deal.Deal_Stage || deal.stage || 'Lead',
    project_type: deal.project_type || deal.Type || deal.type || 'Deal',
    property_address: deal.property_address || deal.Property_Address || deal.Address || '',
    lead_source: deal.lead_source || deal.Lead_Source || deal.source || '',
    notes: deal.notes || deal.Description || deal.description || '',
    quote: deal.quote ?? (
        deal.Amount || deal.amount
            ? { total: Number(deal.Amount || deal.amount) }
            : undefined
    ),
    contact_id: deal.contact_id || deal.Contact_Id || null,
    property_id: deal.property_id || null,
    account_id: deal.account_id || deal.Account_Id || null,
    created_at: deal.created_at || deal.Created_Time || null,
    updated_at: deal.updated_at || deal.Modified_Time || null,
});

// Helper to normalize a Firestore 'leads' document (CRM import) to the common project shape.
// Leads have fields like projectAddress, firstName, lastName, projectType, etc.
const normalizeLead = (lead: any): any => {
    // Build display name from available fields
    const displayName =
        lead.name ||
        (lead.firstName && lead.lastName ? `${lead.firstName} ${lead.lastName}` : null) ||
        lead.projectName ||
        lead.lastName ||
        'Unnamed Lead';

    // Build address from available fields
    const address = [
        lead.property_address ||
        lead.projectAddress ||
        lead.projectStreet ||
        lead.street,
        lead.city,
        lead.state,
        lead.zipCode,
    ].filter(Boolean).join(', ') || '';

    return {
        ...lead,
        _source: 'leads',
        // Normalised fields that ProjectStageLayout + Dashboard expect
        name: displayName,
        current_stage: lead.current_stage || lead.Stage || 'Lead',
        project_type: lead.projectType || lead.project_type || lead.serviceSolution || 'Residential',
        property_address: address,
        // Preserve contact info in a predictable place
        contact_name: displayName,
        contact_email: lead.email || lead.contact?.email || lead.secondaryEmail || '',
        contact_phone: lead.phone || lead.mobile || lead.contactPhone2 || '',
        lead_source: lead.leadSource || lead.lead_source || lead.howDidYouHear || '',
        notes: lead.additionalProjectDetails || lead.notes || '',
        // Timestamps
        created_at: lead.created_at || lead._importedAt || null,
        updated_at: lead.updated_at || lead.created_at || lead._importedAt || null,
    };
};

// Helper to convert CamelCase ProjectInput to SnakeCase for compatibility
const mapProjectToSnakeCase = (input: ProjectInput) => ({
    user_id: input.userId,
    name: input.name,
    project_type: input.type,
    status: 'Active',
    current_stage: 'Lead',
    property_address: input.property.address,
    property_city: input.property.city,
    property_state: input.property.state,
    property_zip: input.property.zip,
    property: input.property,
    insurance: input.insurance,
    organization: input.organization,
    billing: input.billing,
    details: input.details,
});

export const projectService = {
    getAll: async () => {
        const p = await firestoreService.getAllDocuments('projects');
        const l = await firestoreService.getAllDocuments('leads');
        const d = await firestoreService.getAllDocuments('deals');
        const combined = [
            ...(p.data || []),
            ...(l.data || []).map(normalizeLead),
            ...(d.data || []).map(normalizeDeal),
        ];
        return { success: true, data: combined };
    },
    updateRecord: async (id: string, updates: Record<string, any>, sourceHint?: string) => {
        const order = sourceHint === 'leads'
            ? ['leads', 'projects', 'deals']
            : sourceHint === 'deals'
            ? ['deals', 'projects', 'leads']
            : ['projects', 'leads', 'deals'];
        for (const col of order) {
            const res = await firestoreService.updateDocument(col, id, updates);
            if (res.success) return { ...res, collection: col };
        }
        return { success: false, error: 'Record not found in projects, leads, or deals' };
    },
    subscribe: (callback: (data: any[]) => void) => {
        let projects: any[] = [];
        let leads: any[] = [];
        let deals: any[] = [];

        // Only surface records that have not been soft-deleted or promoted (System Rules §7)
        const notify = () => callback(
            [...projects, ...leads, ...deals].filter(r => !r.deleted && !r.converted_to_project)
        );

        const unsubProjects = firestoreService.subscribeToDocuments('projects', (data) => {
            projects = data.map((d: any) => ({ _source: 'projects', ...d }));
            notify();
        });

        const unsubLeads = firestoreService.subscribeToDocuments('leads', (data) => {
            leads = data.map(normalizeLead);
            notify();
        });

        const unsubDeals = onSnapshot(
            collection(db, 'deals'),
            (snap) => {
                deals = snap.docs.map(mapDoc).map(normalizeDeal);
                notify();
            },
            (error) => {
                console.warn('Firestore [deals] subscribe error:', error.code);
                notify();
            }
        );

        return () => {
            unsubProjects();
            unsubLeads();
            unsubDeals();
        };
    },
    subscribeAllWork: (callback: (data: any[]) => void) => {
        let projects: any[] = [];
        let leads: any[] = [];
        let deals: any[] = [];
        const notify = () => callback([...projects, ...leads, ...deals]);

        const unsubP = firestoreService.subscribeToDocuments('projects', (d) => { projects = d; notify(); });
        const unsubL = firestoreService.subscribeToDocuments('leads', (d) => { leads = d; notify(); });
        const unsubD = onSnapshot(
            collection(db, 'deals'),
            (snap) => { deals = snap.docs.map(mapDoc).map(normalizeDeal); notify(); },
            () => notify()
        );

        return () => { unsubP(); unsubL(); unsubD(); };
    },
    subscribeToRecentActivity: (callback: (data: any[]) => void, limitCount = 6) => {
        let projectDocs: any[] = [];
        let leadDocs:    any[] = [];
        let dealDocs:    any[] = [];

        // Helper: coerce Firestore Timestamp OR ISO string to ms
        const toMs = (val: any): number => {
            if (!val) return 0;
            if (typeof val === 'object' && typeof val.seconds === 'number')
                return val.seconds * 1000 + Math.floor((val.nanoseconds || 0) / 1e6);
            const ms = new Date(val).getTime();
            return isNaN(ms) ? 0 : ms;
        };

        // Re-fires on every Firestore snapshot (no one-shot guard)
        const notify = () => {
            const merged = [...projectDocs, ...leadDocs, ...dealDocs]
                .sort((a, b) =>
                    toMs(b.updated_at || b.created_at || b._importedAt) -
                    toMs(a.updated_at || a.created_at || a._importedAt)
                )
                .slice(0, limitCount);
            callback(merged);
        };

        const unsubP = onSnapshot(
            collection(db, 'projects'),
            (snap) => { projectDocs = snap.docs.map(mapDoc); notify(); },
            () => { notify(); }
        );
        const unsubL = onSnapshot(
            collection(db, 'leads'),
            // Apply normalizeLead so name / property_address / stage are standardised
            (snap) => { leadDocs = snap.docs.map(mapDoc).map(normalizeLead); notify(); },
            () => { notify(); }
        );
        const unsubD = onSnapshot(
            collection(db, 'deals'),
            (snap) => { dealDocs = snap.docs.map(mapDoc).map(normalizeDeal); notify(); },
            () => { notify(); }
        );

        return () => { unsubP(); unsubL(); unsubD(); };
    },
    getById: (id: string) => firestoreService.getDocument('projects', id),
    createBatch: (dataArray: any[]) => firestoreService.createBatch('projects', dataArray),

    // Creates Project/Lead and related sub-collections automatically
    createFullProject: async (input: ProjectInput) => {
        try {
            // Determine if it's a lead or project based on current_stage or initial state
            // For now, if stage is 'Lead', it goes to 'leads' collection
            const targetCollection = 'leads'; // New projects start as leads usually

            // 1. Create the Property entry first
            const propertyData = {
                address_full: `${input.property.address}, ${input.property.city}, ${input.property.state} ${input.property.zip}`,
                property_address: input.property.address,
                city: input.property.city,
                state: input.property.state,
                zip: input.property.zip,
                latitude: input.property.latitude,
                longitude: input.property.longitude,
                type: input.type,
                features: []
            };

            const propertyResult = await firestoreService.addDocument('properties', propertyData);
            if (!propertyResult.success) throw new Error(propertyResult.error);
            const propertyId = propertyResult.id;

            // 2. Create the Account (Company) entry if organization info exists
            let accountId = null;
            if (input.organization?.parentCompany) {
                const accountData = {
                    name: input.organization.parentCompany,
                    propertyName: input.organization.propertyName,
                    type: 'Company',
                    created_at: new Date().toISOString()
                };
                const accountResult = await firestoreService.addDocument('accounts', accountData);
                if (accountResult.success) {
                    accountId = accountResult.id;
                }
            }

            // 3. Create the Lead/Project and link
            const projectData = JSON.parse(JSON.stringify(mapProjectToSnakeCase(input)));
            projectData.property_id = propertyId;
            if (accountId) projectData.account_id = accountId;

            const projectResult = await firestoreService.addDocument(targetCollection, projectData);
            if (!projectResult.success) throw new Error(projectResult.error);
            const projectId = projectResult.id;

            if (input.contacts && input.contacts.length > 0) {
                const contactPromises = input.contacts.map(contact =>
                    firestoreService.addDocument('contacts', {
                        project_id: projectId,
                        property_id: propertyId,
                        account_id: accountId,
                        first_name: contact.firstName,
                        last_name: contact.lastName,
                        email: contact.email,
                        phone: contact.phone,
                        role: contact.role,
                        is_primary: contact.isPrimary,
                    })
                );
                await Promise.all(contactPromises);
            }

            return { success: true, projectId, propertyId, accountId };
        } catch (error: any) {
            console.error('Error creating full project:', error);
            return { success: false, error: error.message };
        }
    },

    getFullProject: async (id: string, isLead = false) => {
        try {
            const collectionName = isLead ? 'leads' : 'projects';
            const projectRes = await firestoreService.getDocument(collectionName, id);
            if (!projectRes.success) throw new Error(projectRes.error);
            const project = projectRes.data;

            const contactsQ = query(collection(db, 'contacts'), where('project_id', '==', id));
            const estimatesQ = query(collection(db, 'estimates'), where('project_id', '==', id));

            const [contactsSnap, estimatesSnap] = await Promise.all([getDocs(contactsQ), getDocs(estimatesQ)]);

            const contacts = contactsSnap.docs.map(mapDoc);
            const estimates = estimatesSnap.docs.map(mapDoc);

            return {
                success: true,
                data: {
                    ...project,
                    contacts,
                    estimates
                }
            };
        } catch (error: any) {
            console.error('Error getting full project:', error);
            return { success: false, error: error.message };
        }
    }
};

export const leadService = {
    getAll: () => firestoreService.getAllDocuments('leads'),
    subscribe: (callback: (data: any[]) => void) => firestoreService.subscribeToDocuments('leads', callback),
    getById: (id: string) => firestoreService.getDocument('leads', id),
    update: (id: string, data: any) => firestoreService.updateDocument('leads', id, data),
    delete: (id: string) => firestoreService.deleteDocument('leads', id),

    /**
     * Schedules a follow-up for a lead/project, logs the action, and sends
     * a notification email to the assigned employee.
     */
    scheduleFollowUp: async (opts: {
        projectId: string;
        projectName: string;
        type: 'call' | 'visit';
        date: string;           // YYYY-MM-DD
        time?: string;          // HH:MM
        notes?: string;
        stage?: string;
        assigneeEmail?: string;
        assigneeName?: string;
    }): Promise<{ success: boolean; error?: string }> => {
        try {
            const { emailService } = await import('./emailService');
            const currentUser = session.read();

            // 1. Write follow-up document to Firestore
            const followUpDoc = {
                project_id: opts.projectId,
                project_name: opts.projectName,
                type: opts.type,
                date: opts.date,
                time: opts.time || '',
                notes: opts.notes || '',
                stage: opts.stage || 'Lead',
                assigned_to_email: opts.assigneeEmail || currentUser?.email || '',
                assigned_to_name: opts.assigneeName || currentUser?.name || '',
                created_by: currentUser?.name || 'Unknown',
                created_by_id: currentUser?.id || '',
            };
            const writeResult = await firestoreService.addDocument('followups', followUpDoc);
            if (!writeResult.success) {
                return { success: false, error: writeResult.error };
            }

            // 2. Log the action
            await userLogService.logAction(
                'MEETING_SCHEDULED',
                `Follow-up scheduled for ${opts.projectName} on ${opts.date}`,
                { projectId: opts.projectId, projectName: opts.projectName, date: opts.date, type: opts.type }
            );

            // 3. Send email notification to assignee (best-effort)
            const emailTarget = opts.assigneeEmail || currentUser?.email || '';
            if (emailTarget) {
                emailService.sendFollowUpScheduled({
                    assigneeEmail: emailTarget,
                    assigneeName: opts.assigneeName || currentUser?.name,
                    leadName: opts.projectName,
                    followUpDate: opts.date,
                    followUpTime: opts.time,
                    followUpType: opts.type,
                    notes: opts.notes,
                    stage: opts.stage,
                }).catch((err: any) => {
                    console.error('[leadService] Failed to send follow-up email:', err);
                });
            }

            return { success: true };
        } catch (error: any) {
            console.error('Error in leadService.scheduleFollowUp:', error);
            return { success: false, error: error.message };
        }
    }
};

export const accountService = {
    getAll: () => firestoreService.getAllDocuments('accounts'),
    subscribe: (callback: (data: any[]) => void) => firestoreService.subscribeToDocuments('accounts', callback),
    getById: (id: string) => firestoreService.getDocument('accounts', id),
    create: (data: any) => firestoreService.addDocument('accounts', data),
    update: (id: string, data: any) => firestoreService.updateDocument('accounts', id, data),
    delete: (id: string) => firestoreService.deleteDocument('accounts', id),
    createBatch: (dataArray: any[]) => firestoreService.createBatch('accounts', dataArray)
};

export const contactService = {
    getAll: () => firestoreService.getAllDocuments('contacts'),
    getByProjectId: async (projectId: string) => {
        try {
            const q = query(collection(db, 'contacts'), where('project_id', '==', projectId));
            const snapshot = await getDocs(q);
            return { success: true, data: snapshot.docs.map(mapDoc) };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    },
    getByPhone: async (phone: string) => {
        try {
            const q = query(collection(db, 'contacts'), where('phone', '==', phone));
            const snapshot = await getDocs(q);
            if (snapshot.empty) return { success: false, error: 'Contact not found' };
            return { success: true, data: snapshot.docs.map(mapDoc)[0] };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    },
    getByEmail: async (email: string) => {
        try {
            const q = query(collection(db, 'contacts'), where('email', '==', email.toLowerCase().trim()));
            const snapshot = await getDocs(q);
            if (snapshot.empty) return { success: false, error: 'No contact found with this email' };
            return { success: true, data: snapshot.docs.map(mapDoc)[0] };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    },
    create: (data: any) => firestoreService.addDocument('contacts', data),
    update: (id: string, data: any) => firestoreService.updateDocument('contacts', id, data),
    delete: (id: string) => firestoreService.deleteDocument('contacts', id)
};

export const estimateService = {
    getAll: () => firestoreService.getAllDocuments('estimates'),
    getByProjectId: async (projectId: string) => {
        try {
            const q = query(collection(db, 'estimates'), where('project_id', '==', projectId));
            const snapshot = await getDocs(q);
            return { success: true, data: snapshot.docs.map(mapDoc) };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    },
    create: (data: any) => firestoreService.addDocument('estimates', data),
    update: (id: string, data: any) => firestoreService.updateDocument('estimates', id, data),
    delete: (id: string) => firestoreService.deleteDocument('estimates', id)
};

export const userService = {
    getAll: () => firestoreService.getAllDocuments('users'),
    subscribe: (callback: (data: any[]) => void) => firestoreService.subscribeToDocuments('users', callback),

    // Create a new user — rejects if an account with the same email already exists
    create: async (data: any) => {
        try {
            if (data.email) {
                const normalizedEmail = data.email.toLowerCase().trim();
                const dupCheck = query(collection(db, 'users'), where('email', '==', normalizedEmail));
                const dupSnap = await getDocs(dupCheck);
                if (!dupSnap.empty) {
                    return { success: false, error: `An account with the email "${normalizedEmail}" already exists.` };
                }
                data = { ...data, email: normalizedEmail };
            }
            return firestoreService.addDocument('users', data);
        } catch (error: any) {
            console.error('Error creating user:', error);
            return { success: false, error: error.message };
        }
    },

    // Write a Firestore user doc using a specific ID (e.g. Firebase Auth UID) — rejects duplicates
    createWithId: async (id: string, data: any) => {
        try {
            if (data.email) {
                const normalizedEmail = data.email.toLowerCase().trim();
                const dupCheck = query(collection(db, 'users'), where('email', '==', normalizedEmail));
                const dupSnap = await getDocs(dupCheck);
                // Allow update if the only match is the same document (same id)
                const otherDup = dupSnap.docs.find(d => d.id !== id);
                if (otherDup) {
                    return { success: false, error: `An account with the email "${normalizedEmail}" already exists.` };
                }
                data = { ...data, email: normalizedEmail };
            }
            const cleanData = JSON.parse(JSON.stringify(data));
            const docRef = doc(db, 'users', id);
            await setDoc(docRef, {
                ...cleanData,
                created_at: cleanData.created_at || new Date().toISOString(),
                updated_at: new Date().toISOString()
            });
            return { success: true, id, data: { id, ...cleanData } };
        } catch (error: any) {
            console.error('Error creating user with ID:', error);
            return { success: false, error: error.message };
        }
    },

    update: (id: string, data: any) => firestoreService.updateDocument('users', id, data),
    delete: (id: string) => firestoreService.deleteDocument('users', id),
    getByEmail: async (email: string) => {
        try {
            const q = query(collection(db, 'users'), where('email', '==', email.toLowerCase().trim()));
            const snapshot = await getDocs(q);
            if (snapshot.empty) return { success: false, error: 'No user found with this email' };
            return { success: true, data: snapshot.docs.map(mapDoc)[0] };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    },
    /**
     * SYSTEM RULE: Always use this method for password verification and any
     * security-sensitive lookup. It bypasses the Firestore SDK cache and fetches
     * directly from the server, ensuring the latest password_hash and user data
     * are always used — even immediately after a password reset or profile update.
     */
    getByEmailFromServer: async (email: string) => {
        try {
            const q = query(collection(db, 'users'), where('email', '==', email.toLowerCase().trim()));
            const snapshot = await getDocsFromServer(q);
            if (snapshot.empty) return { success: false, error: 'No user found with this email' };
            return { success: true, data: snapshot.docs.map(mapDoc)[0] };
        } catch (error: any) {
            console.error('Error in verifyResetToken:', error);
            return { success: false, error: error.message };
        }
    },

    /**
     * Completes the password reset.
     *
     * AUTO-DETECTS token type:
     *  - JWT token (starts with "eyJ") → from SMS OTP flow → calls completePasswordReset Cloud Function
     *    which uses Firebase Admin SDK to update the real Firebase Auth password.
     *  - Firestore token → from email reset flow → updates password_hash on the user document.
     */
    completePasswordReset: async (token: string, newPassword: string): Promise<{ success: boolean; error?: string; email?: string }> => {
        try {
            const { emailService } = await import('./emailService');

            // ── JWT path (SMS OTP forgot-password flow) ───────────────────────
            if (token.startsWith('eyJ')) {
                const res = await fetch(`${FUNCTIONS_BASE_URL}/completePasswordReset`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ resetToken: token, newPassword })
                });
                const data = await res.json();
                if (!res.ok) {
                    return { success: false, error: data.error || `HTTP ${res.status}` };
                }
                // Send password-changed confirmation (best-effort — JWT path may not have email)
                if (data.email) {
                    emailService.sendPasswordChangedConfirmation(data.email).catch(() => {});
                }
                return { success: true, email: data.email };
            }

            // ── Firestore token path (email reset flow) ───────────────────────
            // 1. Verify token and get userId + email directly
            const verification = await passwordResetService.verifyToken(token);
            if (!verification.success || !verification.userId) {
                return { success: false, error: verification.error || 'Token verification failed.' };
            }

            // 2. Hash the new password
            const passwordHash = await hashPassword(newPassword);

            // 3. Update password_hash and clear reset token fields on the user document
            const updateResult = await userService.update(verification.userId, {
                password_hash: passwordHash,
                reset_token: null,
                reset_token_expiry: null,
                updated_at: new Date().toISOString()
            });

            if (!updateResult.success) {
                return { success: false, error: updateResult.error || 'Failed to update password.' };
            }

            // 4. Send password-changed security confirmation email
            if (verification.email) {
                emailService.sendPasswordChangedConfirmation(verification.email).catch((err: any) => {
                    console.error('[passwordResetService] Failed to send confirmation email:', err);
                });
            }

            return { success: true, email: verification.email };
        } catch (error: any) {
            console.error('Error in completePasswordReset:', error);
            return { success: false, error: error.message };
        }
    }
};

export const dashboardService = {
    getStats: async () => {
        try {
            const [projects, leads, contacts, estimates] = await Promise.all([
                getDocs(collection(db, 'projects')),
                getDocs(collection(db, 'leads')),
                getDocs(collection(db, 'contacts')),
                getDocs(collection(db, 'estimates'))
            ]);
            return {
                success: true,
                data: {
                    total_projects: projects.size + leads.size,
                    total_contacts: contacts.size,
                    total_estimates: estimates.size,
                    total_revenue: 0
                }
            };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    },

    // Real-time subscription for dashboard KPI stat cards
    subscribeToStats: (callback: (stats: {
        activeProjects: number;
        activeProjectsTrend: string;
        tasksDue: number;
        tasksOverdue: number;
        pendingQuotesCount: number;
        pendingQuotesValue: number;
        unreadMessages: number;
    }) => void) => {
        let projectCount = 0;
        let projectsThisWeek = 0;
        let estimatesCount = 0;
        let estimatesValue = 0;
        let tasksCount = 0;
        let tasksOverdue = 0;
        let messagesCount = 0;

        // Track which core sources have fired (projects + leads)
        let projectsFired = false;
        let leadsFired = false;
        let notified = false;

        const notify = () => {
            // Notify once both core sources have fired
            if (!projectsFired || !leadsFired) return;
            notified = true;
            callback({
                activeProjects: projectCount,
                activeProjectsTrend: projectsThisWeek > 0 ? `+${projectsThisWeek} this week` : 'No new this week',
                tasksDue: tasksCount,
                tasksOverdue,
                pendingQuotesCount: estimatesCount,
                pendingQuotesValue: estimatesValue,
                unreadMessages: messagesCount,
            });
        };

        // Safety timeout: force fire stats after 5s even if a collection is missing
        const safetyTimer = setTimeout(() => {
            if (!notified) {
                projectsFired = true;
                leadsFired = true;
                callback({
                    activeProjects: projectCount,
                    activeProjectsTrend: projectsThisWeek > 0 ? `+${projectsThisWeek} this week` : 'No new this week',
                    tasksDue: tasksCount,
                    tasksOverdue,
                    pendingQuotesCount: estimatesCount,
                    pendingQuotesValue: estimatesValue,
                    unreadMessages: messagesCount,
                });
            }
        }, 5000);

        const oneWeekAgo = new Date();
        oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);

        // Active projects (non-completed)
        let rawProjectCount = 0;
        let rawLeadCount = 0;
        let projectsThisWeekCount = 0;
        let leadsThisWeekCount = 0;

        const recomputeActive = () => {
            projectCount = rawProjectCount + rawLeadCount;
            projectsThisWeek = projectsThisWeekCount + leadsThisWeekCount;
            notify();
        };

        // Projects collection — no orderBy to avoid index requirement
        const unsubProjects = onSnapshot(
            collection(db, 'projects'),
            (snap) => {
                rawProjectCount = snap.docs.filter(d => {
                    const s = (d.data().current_stage || d.data().status || '').toLowerCase();
                    return !s.includes('complet') && !s.includes('past');
                }).length;
                projectsThisWeekCount = snap.docs.filter(d => {
                    const created = d.data().created_at;
                    return created && new Date(created) >= oneWeekAgo;
                }).length;
                projectsFired = true;
                recomputeActive();
            },
            (error) => {
                console.error('🔥 Firestore [projects] stats error:', error.code);
                projectsFired = true;
                notify();
            }
        );

        // Leads collection
        const unsubLeads = onSnapshot(
            collection(db, 'leads'),
            (snap) => {
                rawLeadCount = snap.docs.filter(d => {
                    const s = (d.data().current_stage || '').toLowerCase();
                    return !s.includes('complet') && !s.includes('past');
                }).length;
                leadsThisWeekCount = snap.docs.filter(d => {
                    const created = d.data().created_at;
                    return created && new Date(created) >= oneWeekAgo;
                }).length;
                leadsFired = true;
                recomputeActive();
            },
            (error) => {
                console.error('🔥 Firestore [leads] stats error:', error.code);
                leadsFired = true;
                notify();
            }
        );

        // Estimates — optional, graceful fallback
        const unsubEstimates = onSnapshot(
            collection(db, 'estimates'),
            (snap) => {
                estimatesCount = snap.size;
                estimatesValue = snap.docs.reduce((sum, d) => {
                    const total = d.data().total_price || d.data().total || d.data().amount || 0;
                    return sum + Number(total);
                }, 0);
                notify();
            },
            (error) => {
                console.warn('🔥 Firestore [estimates] not available:', error.code);
                notify();
            }
        );

        // Tasks — optional, graceful fallback
        const unsubTasks = onSnapshot(
            collection(db, 'tasks'),
            (snap) => {
                tasksCount = snap.docs.filter(d => !d.data().completed).length;
                tasksOverdue = snap.docs.filter(d => {
                    const due = d.data().due_date;
                    return !d.data().completed && due && new Date(due) < new Date();
                }).length;
                notify();
            },
            (error) => {
                console.warn('🔥 Firestore [tasks] not available:', error.code);
                notify();
            }
        );

        // Messages — count all unread without a where() to avoid missing index errors
        const unsubMessages = onSnapshot(
            collection(db, 'messages'),
            (snap) => {
                messagesCount = snap.docs.filter(d => d.data().read === false).length;
                notify();
            },
            (error) => {
                console.warn('🔥 Firestore [messages] not available:', error.code);
                notify();
            }
        );

        return () => {
            clearTimeout(safetyTimer);
            unsubProjects();
            unsubLeads();
            unsubEstimates();
            unsubTasks();
            unsubMessages();
        };
    },
    getRecentActivity: async (limitCount = 10) => {
        try {
            const q = query(collection(db, 'projects'), orderBy('created_at', 'desc'), limit(limitCount));
            const snap = await getDocs(q);
            const activitiesCount = snap.docs.map(d => ({
                id: d.id,
                type: 'project_created',
                description: `Project ${d.data().name || 'Unknown'} created`,
                created_at: d.data().created_at
            }));
            return { success: true, data: activitiesCount };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    }
};

export const searchService = {
    searchProjects: async (term: string) => {
        try {
            const q = query(
                collection(db, 'projects'),
                where('name', '>=', term),
                where('name', '<=', term + '\uf8ff')
            );
            const snap = await getDocs(q);
            return { success: true, data: snap.docs.map(mapDoc) };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    }
};

export const storageService = {
    uploadFile: async (file: File, path: string) => {
        try {
            const storageRef = ref(storage, path);
            const snapshot = await uploadBytes(storageRef, file);
            const url = await getDownloadURL(snapshot.ref);
            return { success: true, url, path: snapshot.ref.fullPath };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    }
};

export const customerService = {
    getAllCustomers: () => contactService.getAll(),
    addCustomer: (data: any) => contactService.create(data),
};

// ============================================
// DEALS SERVICE
// ============================================
// The 'deals' collection holds quote-stage CRM records.
// Each deal is associated to a contact via the `contact_id` field.

export const dealService = {
    getAll: () => firestoreService.getAllDocuments('deals'),
    subscribe: (callback: (data: any[]) => void) =>
        firestoreService.subscribeToDocuments('deals', callback),
    getById: (id: string) => firestoreService.getDocument('deals', id),
    create: (data: any) => firestoreService.addDocument('deals', data),
    update: (id: string, data: any) => firestoreService.updateDocument('deals', id, data),
    delete: (id: string) => firestoreService.deleteDocument('deals', id),
    createBatch: (dataArray: any[]) => firestoreService.createBatch('deals', dataArray),

    /** Fetch all deals linked to a specific contact. */
    getByContactId: async (contactId: string) => {
        try {
            const q = query(collection(db, 'deals'), where('contact_id', '==', contactId));
            const snapshot = await getDocs(q);
            return { success: true, data: snapshot.docs.map(mapDoc) };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    },

    /** Fetch all deals at the Quote stage (Stage 3). */
    subscribeToQuoteStage: (callback: (data: any[]) => void) => {
        return onSnapshot(
            collection(db, 'deals'),
            (snapshot) => {
                const data = snapshot.docs
                    .map(mapDoc)
                    .filter((d) => {
                        const stage = (d.current_stage || d.stage || '').toLowerCase();
                        return stage.includes('quote') || stage.includes('stage 3');
                    })
                    .sort((a, b) => {
                        const aVal = a.created_at || a.createdTime || '';
                        const bVal = b.created_at || b.createdTime || '';
                        return bVal > aVal ? 1 : bVal < aVal ? -1 : 0;
                    });
                callback(data);
            },
            (error) => {
                console.error(`🔥 Firestore [deals] error:`, error.code, error.message);
                callback([]);
            }
        );
    },
};

export const propertyService = {
    getAll: () => firestoreService.getAllDocuments('properties'),
    subscribe: (callback: (data: any[]) => void) => firestoreService.subscribeToDocuments('properties', callback),
    getById: (id: string) => firestoreService.getDocument('properties', id),
    create: (data: any) => firestoreService.addDocument('properties', data),
    update: (id: string, data: any) => firestoreService.updateDocument('properties', id, data),
    delete: (id: string) => firestoreService.deleteDocument('properties', id)
};

// ============================================
// USER LOG SERVICE
// ============================================
export interface UserLog {
    id?: string;
    userId: string;
    userName: string;
    userRole: string;
    actionType: string;
    description: string;
    payload?: Record<string, any>;
    timestamp: string;
    // IP geolocation fields — populated on login events
    ipAddress?: string;
    city?: string;
    region?: string;
    country?: string;
    countryName?: string;
    latitude?: number | null;
    longitude?: number | null;
    timezone?: string;
}

export const userLogService = {
    getAll: () => firestoreService.getAllDocuments('user_log'),
    subscribe: (callback: (data: any[]) => void) => firestoreService.subscribeToDocuments('user_log', callback),
    logAction: async (
        actionType: string,
        description: string,
        payload?: Record<string, any>,
        userContext?: { id: string; name: string; role: string }
    ) => {
        const currentUser = userContext || session.read();
        const userId = currentUser?.id || 'anonymous';
        const userName = currentUser?.name || 'Anonymous';
        const userRole = currentUser?.role || 'Guest';

        const logDoc = {
            userId,
            userName,
            userRole,
            actionType,
            description,
            // Ensure required payload fields per System Rules §7.2
            payload: {
                recordId: payload?.recordId || '',
                recordName: payload?.recordName || payload?.name || '',
                collection: payload?.collection || '',
                stage: payload?.stage || '',
                reason: payload?.reason || '',
                changes: payload?.changes || [],
                ...(payload || {}),
            },
            timestamp: new Date().toISOString(),
            read: false,
        };

        try {
            const result = await firestoreService.addDocument('user_log', logDoc);
            return result;
        } catch (error: any) {
            console.warn('Failed to write user action to user_log:', error);
            return { success: false, error: error.message };
        }
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// SMS OTP Service (for Forgot Password via phone number)
// Calls Firebase Cloud Functions: sendSmsOtp / verifySmsOtp
// ─────────────────────────────────────────────────────────────────────────────

const FIREBASE_PROJECT_ID = (import.meta as any).env?.VITE_FIREBASE_PROJECT_ID || 'rhive-os';
const FUNCTIONS_REGION = 'us-central1';
// Always use the deployed production Cloud Functions (emulator not in use)
const FUNCTIONS_BASE_URL = `https://${FUNCTIONS_REGION}-${FIREBASE_PROJECT_ID}.cloudfunctions.net`;

export const smsOtpService = {
    /**
     * Step 1: Send OTP to phone number
     * Calls the sendSmsOtp Cloud Function
     */
    sendOtp: async (phone: string): Promise<{ success: boolean; error?: string; devCode?: string }> => {
        try {
            const res = await fetch(`${FUNCTIONS_BASE_URL}/sendSmsOtp`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ phone })
            });
            const data = await res.json();
            if (!res.ok) {
                return { success: false, error: data.error || `HTTP ${res.status}` };
            }
            return { success: true, devCode: data.code }; // devCode only set in dev/simulation mode
        } catch (error: any) {
            console.error('[smsOtpService.sendOtp]', error);
            return { success: false, error: 'Network error. Could not reach the OTP service.' };
        }
    },

    /**
     * Step 2: Verify OTP code
     * Calls the verifySmsOtp Cloud Function → returns a short-lived resetToken
     */
    verifyOtp: async (phone: string, code: string): Promise<{ success: boolean; resetToken?: string; email?: string | null; error?: string }> => {
        try {
            const res = await fetch(`${FUNCTIONS_BASE_URL}/verifySmsOtp`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ phone, code })
            });
            const data = await res.json();
            if (!res.ok) {
                return { success: false, error: data.error || `HTTP ${res.status}` };
            }
            return { success: true, resetToken: data.resetToken, email: data.email };
        } catch (error: any) {
            console.error('[smsOtpService.verifyOtp]', error);
            return { success: false, error: 'Network error. Could not verify the OTP.' };
        }
    }
};


// ─────────────────────────────────────────────────────────────────────────────
// SECURITY NOTIFICATION SERVICE
// Sends email alerts to users when their password or email address is changed.
// Uses Cloud Functions which write to the `mail` Firestore collection.
// ─────────────────────────────────────────────────────────────────────────────

export const securityNotificationService = {
    /**
     * Sends a "Your Password Was Changed" security notification to the given email.
     * Non-blocking — call after a successful password update; failures are swallowed.
     */
    sendPasswordChangedEmail: async (email: string, userName: string): Promise<void> => {
        if (!email) return;
        try {
            await fetch(`${FUNCTIONS_BASE_URL}/sendPasswordChangeNotification`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, userName })
            });
        } catch (err: any) {
            console.warn('[securityNotificationService] sendPasswordChangedEmail failed silently:', err?.message);
        }
    },

    /**
     * Sends a "Your Account Email Was Updated" notification to BOTH old and new addresses.
     * Non-blocking — call after a successful email update; failures are swallowed.
     */
    sendEmailChangedEmail: async (oldEmail: string, newEmail: string, userName: string): Promise<void> => {
        if (!oldEmail && !newEmail) return;
        try {
            await fetch(`${FUNCTIONS_BASE_URL}/sendEmailChangeNotification`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ oldEmail, newEmail, userName })
            });
        } catch (err: any) {
            console.warn('[securityNotificationService] sendEmailChangedEmail failed silently:', err?.message);
        }
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// CTA LEAD SERVICE
// Sends SMS notification leads to RHIVE Construction (+14354176637) via JustCall.
// ─────────────────────────────────────────────────────────────────────────────

export const ctaLeadService = {
    sendNotification: async (address: string, phone: string, email: string, concern: string): Promise<{ success: boolean; error?: string }> => {
        try {
            const res = await fetch(`${FUNCTIONS_BASE_URL}/justCallWebhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    type: 'client.cta_lead',
                    data: { address, phone, email, concern }
                })
            });
            const data = await res.json();
            if (!res.ok) {
                return { success: false, error: data.error || `HTTP ${res.status}` };
            }
            return { success: true };
        } catch (error: any) {
            console.error('[ctaLeadService.sendNotification]', error);
            return { success: false, error: 'Network error. Could not send the contact notification.' };
        }
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// CRM INBOX SERVICE
// Standalone messaging system powered by Firestore & JustCall API.
// Official RHIVE line: (435) 417-6637 (+14354176637)
// ─────────────────────────────────────────────────────────────────────────────

export const crmInboxService = {
    RHIVE_PHONE_NUMBER: '(435) 417-6637',
    RHIVE_RAW_NUMBER: '+14354176637',

    subscribeToMessages: (callback: (messages: any[]) => void) => {
        try {
            const q = query(collection(db, 'inbox_messages'), orderBy('created_at', 'desc'));
            return onSnapshot(q, (snapshot) => {
                const msgs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                callback(msgs);
            }, (error) => {
                console.warn('[crmInboxService.subscribeToMessages] Snapshot error:', error);
            });
        } catch (e) {
            console.warn('[crmInboxService] Could not establish Firestore listener:', e);
            return () => {};
        }
    },

    sendMessage: async (payload: {
        channel: 'text' | 'email' | 'call';
        recipientPhone?: string;
        recipientEmail?: string;
        recipientName: string;
        messageBody: string;
        subject?: string;
        senderName?: string;
        clientId?: string;
        clientName?: string;
        campusName?: string;
        assignedTo?: string;
        callDuration?: string;
        callOutcome?: string;
    }): Promise<{ success: boolean; data?: any; error?: string }> => {
        try {
            // Dispatch via Cloud Function (which invokes JustCall API with +14354176637)
            const res = await fetch(`${FUNCTIONS_BASE_URL}/sendCrmMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (res.ok) {
                const json = await res.json();
                return { success: true, data: json.message };
            }

            console.warn('[crmInboxService] Cloud function returned status', res.status, '- Falling back to client-side Firestore write.');
        } catch (err: any) {
            console.warn('[crmInboxService] Direct cloud call failed, using client Firestore fallback:', err.message);
        }

        // Resilient Fallback: Write directly to Firestore inbox_messages
        try {
            const isCall = payload.channel === 'call';
            const fallbackDoc = {
                channel: payload.channel,
                direction: isCall ? 'inbound' : 'outbound',
                folder: isCall ? 'inbox' : 'sent',
                senderName: isCall ? payload.recipientName : (payload.senderName || 'Kara'),
                senderPhone: isCall ? (payload.recipientPhone || '') : '+14354176637',
                senderEmail: isCall ? (payload.recipientEmail || null) : 'Office@RhiveConstruction.com',
                recipientName: isCall ? (payload.senderName || 'RHIVE Office') : payload.recipientName,
                recipientPhone: isCall ? '+14354176637' : (payload.recipientPhone || null),
                recipientEmail: isCall ? 'Office@RhiveConstruction.com' : (payload.recipientEmail || null),
                subject: payload.subject || null,
                body: payload.messageBody || (isCall ? `Logged Call: ${payload.callOutcome || 'Completed'} (${payload.callDuration || '0s'})` : ''),
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                created_at: new Date().toISOString(),
                unread: isCall,
                client_id: payload.clientId || null,
                client_name: payload.clientName || null,
                campus_name: payload.campusName || null,
                assigned_to: payload.assignedTo || payload.senderName || 'Kara',
                delivery_status: 'sent',
                call_duration: payload.callDuration || null,
                call_outcome: payload.callOutcome || null
            };

            const ref = await addDoc(collection(db, 'inbox_messages'), fallbackDoc);

            // Also queue to mail_outbox if email channel
            if (payload.channel === 'email' && payload.recipientEmail) {
                try {
                    await addDoc(collection(db, 'mail_outbox'), {
                        to: payload.recipientEmail,
                        from: 'RHIVE Office <Office@RhiveConstruction.com>',
                        replyTo: 'Office@RhiveConstruction.com',
                        message: {
                            subject: payload.subject || 'Project Update from RHIVE Construction',
                            text: payload.messageBody,
                            html: `<div style="font-family:sans-serif;background:#050505;color:#f3f4f6;padding:24px;border-radius:8px;">
                                <h2 style="color:#ec028b;margin:0 0 16px;">RHIVE Construction</h2>
                                <p style="margin:0 0 16px;line-height:1.6;font-size:14px;color:#d1d5db;">${payload.messageBody.replace(/\n/g, '<br/>')}</p>
                                <hr style="border:none;border-top:1px solid #374151;margin:24px 0 16px;"/>
                                <p style="margin:0;font-size:12px;color:#9ca3af;">RHIVE Construction • (435) 417-6637 • Salt Lake City, Utah</p>
                            </div>`
                        },
                        createdAt: new Date().toISOString()
                    });
                } catch (emailErr) {
                    console.warn('[crmInboxService] Failed to queue to mail_outbox:', emailErr);
                }
            }

            return { success: true, data: { id: ref.id, ...fallbackDoc } };
        } catch (fbErr: any) {
            console.error('[crmInboxService.sendMessage] Fallback error:', fbErr);
            return { success: false, error: fbErr.message };
        }
    },

    toggleReadStatus: async (id: string, unread: boolean) => {
        try {
            await updateDoc(doc(db, 'inbox_messages', id), {
                unread,
                updated_at: new Date().toISOString()
            });
            return { success: true };
        } catch (err: any) {
            console.error('[crmInboxService.toggleReadStatus]', err);
            return { success: false, error: err.message };
        }
    },

    moveToFolder: async (id: string, folder: string) => {
        try {
            await updateDoc(doc(db, 'inbox_messages', id), {
                folder,
                updated_at: new Date().toISOString()
            });
            return { success: true };
        } catch (err: any) {
            console.error('[crmInboxService.moveToFolder]', err);
            return { success: false, error: err.message };
        }
    },

    sendBatchCampaign: async (opts: {
        campaignName: string;
        subject: string;
        body: string;
        isHtml?: boolean;
        recipients: Array<{
            name: string;
            email: string;
            client_id?: string;
            client_name?: string;
            campus_name?: string;
            stage?: string;
        }>;
        senderName?: string;
        senderEmail?: string;
    }): Promise<{
        success: boolean;
        count: number;
        queuedCount: number;
        sentMessages: any[];
        campaignLog?: any;
        error?: string;
    }> => {
        try {
            const campaignId = `CAMP-${Date.now()}`;
            const sName = opts.senderName || 'Kara';
            const sEmail = opts.senderEmail || 'kara@rhiveconstruction.com';
            const isHtml = Boolean(opts.isHtml);
            const sentMessages: any[] = [];
            let queuedCount = 0;
            let firstQueueError: string | undefined;

            const stripHtmlToText = (html: string) =>
                html
                    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
                    .replace(/<br\s*\/?>/gi, '\n')
                    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
                    .replace(/<[^>]+>/g, ' ')
                    .replace(/&nbsp;/gi, ' ')
                    .replace(/&amp;/gi, '&')
                    .replace(/&lt;/gi, '<')
                    .replace(/&gt;/gi, '>')
                    .replace(/[ \t]+/g, ' ')
                    .replace(/\n\s*\n+/g, '\n\n')
                    .trim();

            for (let i = 0; i < opts.recipients.length; i++) {
                const r = opts.recipients[i];
                if (!r.email) continue;
                const firstName = (r.name || 'Valued Client').split(' ')[0];
                const clientName = r.client_name || r.name || 'Valued Client';
                const campusName = r.campus_name || 'Your Property';

                // Replace tokens
                const personalizedSubject = opts.subject
                    .replace(/\{\{first_name\}\}/gi, firstName)
                    .replace(/\{\{client_name\}\}/gi, clientName)
                    .replace(/\{\{campus_name\}\}/gi, campusName);

                const personalizedBody = opts.body
                    .replace(/\{\{first_name\}\}/gi, firstName)
                    .replace(/\{\{client_name\}\}/gi, clientName)
                    .replace(/\{\{campus_name\}\}/gi, campusName);

                const textPayload = isHtml ? stripHtmlToText(personalizedBody) : personalizedBody;
                const htmlPayload = isHtml
                    ? personalizedBody
                    : `<div style="font-family:sans-serif;background:#050505;color:#f3f4f6;padding:28px;border-radius:8px;max-width:600px;margin:0 auto;border:1px solid #1f2937;">
                                <div style="display:flex;align-items:center;margin-bottom:20px;">
                                    <h2 style="color:#ec028b;margin:0;font-size:20px;letter-spacing:1px;font-weight:900;">RHIVE CONSTRUCTION</h2>
                                </div>
                                <h3 style="color:#ffffff;margin:0 0 16px;font-size:16px;">${personalizedSubject}</h3>
                                <p style="margin:0 0 20px;line-height:1.7;font-size:14px;color:#d1d5db;white-space:pre-wrap;">${personalizedBody.replace(/\n/g, '<br/>')}</p>
                                <div style="margin:24px 0;text-align:center;">
                                    <a href="https://app.rhiveconstruction.com" style="background:#ec028b;color:#ffffff;padding:12px 24px;border-radius:4px;font-weight:bold;text-decoration:none;display:inline-block;font-size:13px;letter-spacing:1px;">
                                        VIEW PROJECT PORTAL →
                                    </a>
                                </div>
                                <hr style="border:none;border-top:1px solid #27272a;margin:28px 0 16px;"/>
                                <p style="margin:0;font-size:12px;color:#71717a;line-height:1.5;">
                                    RHIVE Construction • Official Communications • Salt Lake City, Utah<br/>
                                    Phone: (435) 417-6637 • Email: support@rhiveconstruction.com
                                </p>
                            </div>`;

                // 1. Queue to mail_outbox
                let queuedOk = false;
                try {
                    await addDoc(collection(db, 'mail_outbox'), {
                        to: r.email,
                        from: `RHIVE Office <Office@RhiveConstruction.com>`,
                        replyTo: 'Office@RhiveConstruction.com',
                        message: {
                            subject: personalizedSubject,
                            text: textPayload,
                            html: htmlPayload
                        },
                        campaign_id: campaignId,
                        is_html: isHtml,
                        createdAt: new Date().toISOString()
                    });
                    queuedOk = true;
                    queuedCount++;
                } catch (queueErr: any) {
                    console.warn('[crmInboxService.sendBatchCampaign] queue error:', queueErr);
                    if (!firstQueueError) firstQueueError = queueErr?.message || 'Firestore write rejected';
                }

                // 2. Mirror into inbox_messages under sent (and return for immediate UI state)
                const msgPayload = {
                    channel: 'email' as const,
                    direction: 'outbound' as const,
                    folder: 'sent' as const,
                    senderName: sName,
                    senderEmail: sEmail,
                    recipientName: r.name,
                    recipientEmail: r.email,
                    subject: personalizedSubject,
                    body: textPayload || '[HTML Email Campaign]',
                    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                    created_at: new Date().toISOString(),
                    unread: false,
                    client_id: r.client_id || null,
                    client_name: r.client_name || r.name,
                    campus_name: r.campus_name || null,
                    assigned_to: sName,
                    delivery_status: queuedOk ? 'queued_campaign' : 'failed_permissions',
                    campaign_id: campaignId,
                    is_html: isHtml
                };

                let msgId = `MSG-CAMP-${Date.now()}-${i}`;
                try {
                    const msgRef = await addDoc(collection(db, 'inbox_messages'), msgPayload);
                    msgId = msgRef.id;
                } catch (msgErr) {
                    console.warn('[crmInboxService.sendBatchCampaign] message error:', msgErr);
                }

                sentMessages.push({ id: msgId, ...msgPayload });
            }

            // 3. Log campaign record
            const campaignLog = {
                id: campaignId,
                title: opts.campaignName,
                subject: opts.subject,
                body: opts.body,
                is_html: isHtml,
                recipient_count: opts.recipients.length,
                queued_count: queuedCount,
                sender_name: sName,
                status: queuedCount > 0 ? 'completed' : 'failed',
                created_at: new Date().toISOString(),
                sent_at: new Date().toISOString()
            };
            try {
                await addDoc(collection(db, 'campaign_logs'), campaignLog);
            } catch (campErr) {
                console.warn('[crmInboxService.sendBatchCampaign] camp error:', campErr);
            }

            if (queuedCount === 0) {
                return {
                    success: false,
                    count: opts.recipients.length,
                    queuedCount: 0,
                    sentMessages,
                    campaignLog,
                    error: firstQueueError || 'Emails could not be queued to Firestore mail_outbox.'
                };
            }

            return { success: true, count: queuedCount, queuedCount, sentMessages, campaignLog };
        } catch (error: any) {
            console.error('[crmInboxService.sendBatchCampaign] Error:', error);
            return { success: false, count: 0, queuedCount: 0, sentMessages: [], error: error.message };
        }
    },

    subscribeToCampaigns: (callback: (campaigns: any[]) => void) => {
        try {
            const q = query(collection(db, 'campaign_logs'), orderBy('created_at', 'desc'));
            return onSnapshot(q, (snapshot) => {
                const camps = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                callback(camps);
            }, (error) => {
                console.warn('[crmInboxService.subscribeToCampaigns] Snapshot error:', error);
            });
        } catch (e) {
            console.warn('[crmInboxService] Could not establish campaigns listener:', e);
            return () => {};
        }
    },

    syncInboundEmails: async (limit = 20): Promise<{ success: boolean; importedCount: number; error?: string }> => {
        try {
            const res = await fetch(`${FUNCTIONS_BASE_URL}/syncInboundEmails`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ limit })
            });
            const json = await res.json();
            if (!res.ok) {
                return { success: false, importedCount: 0, error: json.error || `HTTP ${res.status}` };
            }
            return { success: true, importedCount: json.importedCount || 0 };
        } catch (err: any) {
            console.warn('[crmInboxService.syncInboundEmails] Error:', err);
            return { success: false, importedCount: 0, error: err.message };
        }
    }
};
