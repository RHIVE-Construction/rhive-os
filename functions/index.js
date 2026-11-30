require('dotenv').config();
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
const { GoogleGenAI } = require('@google/genai');
const axios = require('axios');
const crypto = require('crypto');

admin.initializeApp();
const cors = require('cors')({ origin: true });

// Configuration
const JUSTCALL_API_KEY = process.env.JUSTCALL_API_KEY;
const JUSTCALL_API_SECRET = process.env.JUSTCALL_API_SECRET;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

let genAI = null;
if (GEMINI_API_KEY) {
    try {
        const { GoogleGenAI } = require('@google/genai');
        genAI = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
    } catch (e) {
        console.error("Failed to initialize GoogleGenAI:", e.message);
    }
}

/**
 * Generates variations of a phone number to improve lookup success.
 * Handles formats like: +14636346346, 4636346346, (463) 634-6346, 463-634-6346
 */
function getPhoneVariations(phone) {
    if (!phone) return [];
    const variations = new Set();
    const cleanPhone = String(phone).trim();

    // 1. Original
    variations.add(cleanPhone);

    // 2. Digits only
    const digits = cleanPhone.replace(/\D/g, '');
    if (digits) {
        variations.add(digits);

        // 3. Handle US Numbers (10 or 11 digits)
        let tenDigits = "";
        if (digits.length === 10) tenDigits = digits;
        else if (digits.length === 11 && digits.startsWith('1')) tenDigits = digits.substring(1);

        if (tenDigits) {
            variations.add(tenDigits);
            variations.add(`1${tenDigits}`);
            variations.add(`+1${tenDigits}`);
            // Dashboard format: (463) 634-6346
            variations.add(`(${tenDigits.substring(0, 3)}) ${tenDigits.substring(3, 6)}-${tenDigits.substring(6)}`);
            // Dash format: 463-634-6346
            variations.add(`${tenDigits.substring(0, 3)}-${tenDigits.substring(3, 6)}-${tenDigits.substring(6)}`);
        }
    }

    return Array.from(variations).slice(0, 10); // Firestore 'in' operator limit is 10
}

/**
 * 1. JustCall Lookup (For AI Agent)
 * JustCall hits this to get details about a caller in real-time.
 */
exports.justCallLookup = functions.https.onRequest((req, res) => {
    return cors(req, res, async () => {
        const phoneNumber = req.query.phone || req.body.phone;
        if (!phoneNumber) return res.status(400).json({ error: "No phone number provided" });

        try {
            const db = admin.firestore();

            // 1. Search Contacts (using flexible variations)
            const variations = getPhoneVariations(phoneNumber);
            const contactSnapshot = await db.collection('contacts').where('phone', 'in', variations).limit(1).get();
            let customerData = null;
            let contactId = null;

            if (!contactSnapshot.empty) {
                customerData = contactSnapshot.docs[0].data();
                contactId = contactSnapshot.docs[0].id;
            }

            // 2. Search Projects (Check both 'project' and 'projects' as per user notes)
            let projectData = null;
            let projectId = customerData ? customerData.project_id : null;
            if (projectId) {
                const pDoc = await db.collection('project').doc(projectId).get();
                if (pDoc.exists) projectData = pDoc.data();
                else {
                    const pDoc2 = await db.collection('projects').doc(projectId).get();
                    if (pDoc2.exists) projectData = pDoc2.data();
                }
            }

            // 2.5. Identify Property
            let propertyData = null;
            let propertyId = projectData ? projectData.property_id : null;
            if (propertyId) {
                const propDoc = await db.collection('properties').doc(propertyId).get();
                if (propDoc.exists) propertyData = propDoc.data();
            } else if (projectData && projectData.property) {
                propertyData = projectData.property; // nested property object
            }

            // 3. Prepare context for Gemini
            const customerName = customerData ? `${customerData.first_name} ${customerData.last_name}` : "Unknown (New Lead)";
            const customerStatus = projectData ? projectData.status : (customerData ? customerData.status : "New");
            const lastProject = projectData ? (projectData.name || "Untitled Project") : (customerData ? (customerData.last_project || "None") : "None");
            const propertyAddress = propertyData ? (propertyData.address || propertyData.property_address || "Unknown Property") : "None";

            const prompt = `You are the AI Voice Agent for RHIVE Construction. 
            Customer: ${customerName}, 
            Status: ${customerStatus}, 
            Current Project: ${lastProject},
            Property Address: ${propertyAddress}. 
            Generate a brief (max 15 words) personalized greeting. 
            Format: Just the text.`;

            let personalizedGreeting = `Hello, thanks for calling RHIVE Construction. How can I help you?`;
            if (GEMINI_API_KEY && genAI) {
                try {
                    const result = await genAI.models.generateContent({
                        model: "gemini-2.5-flash",
                        contents: [{ parts: [{ text: prompt }] }]
                    });

                    if (result && result.candidates && result.candidates[0]) {
                        personalizedGreeting = result.candidates[0].content.parts[0].text.trim().replace(/["]+/g, '');
                    }
                } catch (e) { console.error("Gemini Error", e); }
            }

            const accountId = customerData ? customerData.account_id : (projectData ? projectData.account_id : null);

            return res.status(200).json({
                found: !!customerData,
                firstName: customerData ? customerData.first_name : "Guest",
                lastName: customerData ? customerData.last_name : "",
                personalizedGreeting,
                status: customerStatus,
                lastProject,
                
                // Identity Variables for the AI Call Bot
                contactId: contactId,
                accountId: accountId,
                projectId: projectId,
                propertyId: propertyId,
                propertyAddress: propertyAddress !== "None" ? propertyAddress : null
            });
        } catch (error) {
            console.error("JustCall Lookup Error:", error);
            return res.status(500).json({ error: error.message });
        }
    });
});

/**
 * 1b. JustCall Information Query (Enhanced)
 * A more detailed endpoint for JustCall bots to fetch full project/property details.
 */
exports.justCallInformation = functions.https.onRequest((req, res) => {
    return cors(req, res, async () => {
        const phoneNumber = req.query.phone || req.body.phone;
        if (!phoneNumber) return res.status(400).json({ error: "No phone number provided" });

        try {
            const db = admin.firestore();

            // 1. Fetch Contact (using flexible variations)
            const variations = getPhoneVariations(phoneNumber);
            const contactSnapshot = await db.collection('contacts').where('phone', 'in', variations).limit(1).get();

            if (contactSnapshot.empty) {
                return res.status(200).json({ found: false, message: "No contact found for this number.", tried: variations });
            }

            const contact = { id: contactSnapshot.docs[0].id, ...contactSnapshot.docs[0].data() };

            // 2. Fetch Project(s)
            let projects = [];
            if (contact.project_id) {
                const p1 = await db.collection('project').doc(contact.project_id).get();
                if (p1.exists) projects.push({ id: p1.id, ...p1.data() });

                const p2 = await db.collection('projects').doc(contact.project_id).get();
                if (p2.exists) projects.push({ id: p2.id, ...p2.data() });
            } else {
                // Search by contact ID in case project_id isn't on contact but contact_id is on project
                const q1 = await db.collection('project').where('contact_id', '==', contact.id).get();
                q1.forEach(doc => projects.push({ id: doc.id, ...doc.data() }));

                const q2 = await db.collection('projects').where('contact_id', '==', contact.id).get();
                q2.forEach(doc => projects.push({ id: doc.id, ...doc.data() }));
            }

            // 3. Fetch Property Details (if exists as a separate collection)
            let propertiesList = [];
            for (const proj of projects) {
                if (proj.property_id) {
                    const propDoc = await db.collection('properties').doc(proj.property_id).get();
                    if (propDoc.exists) propertiesList.push({ id: propDoc.id, ...propDoc.data() });
                }
                // Also check if property info is nested in project
                if (proj.property && !propertiesList.some(p => p.address === proj.property.address)) {
                    propertiesList.push(proj.property);
                }
            }

            // 3.5 Fetch Recent Call History
            let recentCalls = [];
            try {
                const callLogsSnapshot = await db.collection('call_logs')
                    .where('contact_number', 'in', variations)
                    .get();
                    
                if (!callLogsSnapshot.empty) {
                    recentCalls = callLogsSnapshot.docs
                        .map(doc => doc.data())
                        .sort((a, b) => {
                            const timeA = a.timestamp && a.timestamp.toMillis ? a.timestamp.toMillis() : 0;
                            const timeB = b.timestamp && b.timestamp.toMillis ? b.timestamp.toMillis() : 0;
                            return timeB - timeA;
                        })
                        .slice(0, 3); // Get 3 most recent calls
                }
            } catch (err) {
                console.error("Error fetching recent calls:", err);
            }

            const callsSummary = recentCalls.length > 0 
                ? recentCalls.map(c => `Date: ${c.call_date || 'Unknown Date'} (Duration: ${c.duration || 0}s)`).join(' | ')
                : 'None';

            // 4. Summarize for AI Bot
            const contextSummary = `
                Customer: ${contact.first_name} ${contact.last_name}
                Email: ${contact.email || 'N/A'}
                Projects: ${projects.map(p => `${p.name} (Status: ${p.status || 'Unknown'})`).join(', ') || 'None'}
                Properties: ${propertiesList.map(p => p.address || p.property_address || 'Unknown').join(', ') || 'None'}
                Recent Call History: ${callsSummary}
            `.trim();

            return res.status(200).json({
                found: true,
                contact,
                projects,
                properties: propertiesList,
                recentCalls,
                contextSummary
            });
        } catch (error) {
            console.error("JustCall Info Error:", error);
            return res.status(500).json({ error: error.message });
        }
    });
});

/**
 * 2. Sync Firebase -> JustCall
 * Automatically adds contacts to JustCall when created in Firebase.
 */
exports.onContactCreatedSyncToJustCall = functions.firestore
    .document('contacts/{contactId}')
    .onCreate(async (snapshot, context) => {
        const data = snapshot.data();

        if (!JUSTCALL_API_KEY || !JUSTCALL_API_SECRET) {
            console.error("JustCall API Keys not set in environment.");
            return null;
        }

        try {
            await axios.post('https://api.justcall.io/v2.1/contacts', {
                first_name: data.first_name || 'Unknown',
                last_name: data.last_name || '',
                contact_number: data.phone,
                email: data.email || ""
            }, {
                headers: {
                    'Authorization': `${JUSTCALL_API_KEY}:${JUSTCALL_API_SECRET}`,
                    'Content-Type': 'application/json'
                }
            });
            console.log(`Successfully synced ${data.first_name || 'Unknown'} to JustCall.`);
        } catch (error) {
            console.error("Error syncing to JustCall:", error.response?.data || error.message);
        }
    });

/**
 * Helper: Verify JustCall Dynamic Webhook Signature (SHA256)
 * Docs: https://developer.justcall.io/docs/dynamic-webhook-signatures
 *
 * JustCall signs each webhook with:
 *   payload = SECRET | encodeURIComponent(webhook_url) | event_type | timestamp
 *   signature = HMAC-SHA256(payload, SECRET)
 */
function verifyJustCallSignature(req, body) {
    const incomingSignature = req.headers['x-justcall-signature'];
    const timestamp = req.headers['x-justcall-request-timestamp'];
    const webhookUrl = body.webhook_url;
    const eventType = body.type;

    if (!incomingSignature || !timestamp || !webhookUrl || !eventType) {
        console.warn('JustCall signature verification: missing required headers/fields.');
        return false;
    }

    const secret = JUSTCALL_API_SECRET;
    const encodedUrl = encodeURIComponent(webhookUrl);
    const payload = `${secret}|${encodedUrl}|${eventType}|${timestamp}`;
    const expectedSignature = crypto
        .createHmac('sha256', secret)
        .update(payload)
        .digest('hex');

    const signatureMatch = crypto.timingSafeEqual(
        Buffer.from(incomingSignature, 'hex'),
        Buffer.from(expectedSignature, 'hex')
    );

    if (!signatureMatch) {
        console.warn('JustCall signature mismatch! Possible spoofed request.');
    }
    return signatureMatch;
}

/**
 * 3. JustCall -> Firebase (Call & SMS Logging with Signature Verification)
 * Receives verified webhooks from JustCall and logs them to Firestore.
 */
exports.justCallWebhook = functions.runWith({ secrets: ['JUSTCALL_API_KEY', 'JUSTCALL_API_SECRET', 'JUSTCALL_FROM_NUMBER'] }).https.onRequest((req, res) => {
    return cors(req, res, async () => {
        if (req.method !== 'POST') {
            return res.status(405).json({ error: 'Method Not Allowed' });
        }

        const body = req.body;
        const signatureVersion = req.headers['x-justcall-signature-version'];

        // --- Signature Verification (v1) ---
        if (signatureVersion === 'v1') {
            if (!verifyJustCallSignature(req, body)) {
                return res.status(401).json({ error: 'Invalid webhook signature.' });
            }
        } else {
            // Log but do not reject ??? older webhooks may not include signature headers
            console.warn('No x-justcall-signature-version header. Proceeding without verification.');
        }

        const eventType = body.type || body.event;
        const db = admin.firestore();

        // Handle CTA Lead Notifications
        if (eventType === 'client.cta_lead') {
            const { address, phone, email, concern } = body.data || {};
            if (!phone) {
                return res.status(400).json({ error: 'Missing phone number' });
            }

            try {
                // Format the SMS
                const smsMessage = `New RHIVE CTA Lead Inquiry:\nConcern: ${concern || 'General'}\nAddress: ${address || 'Not Provided'}\nPhone: ${phone}\nEmail: ${email || 'Not Provided'}`;

                const apiKey = process.env.JUSTCALL_API_KEY || '';
                const apiSecret = process.env.JUSTCALL_API_SECRET || '';
                const fromNumber = process.env.JUSTCALL_FROM_NUMBER || '+14354176637';

                let smsSent = false;
                let smsError = '';

                if (apiKey && apiSecret && fromNumber) {
                    let formattedFrom = fromNumber.trim();
                    if (!formattedFrom.startsWith('+')) {
                        if (formattedFrom.length === 11 && formattedFrom.startsWith('1')) formattedFrom = `+${formattedFrom}`;
                        else if (formattedFrom.length === 10) formattedFrom = `+1${formattedFrom}`;
                        else formattedFrom = '+14354176637';
                    }

                    const payload = {
                        justcall_number: formattedFrom,
                        contact_number: '+14354176637',
                        body: smsMessage
                    };

                    const response = await axios.post('https://api.justcall.io/v2.1/texts/new', payload, {
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `${apiKey}:${apiSecret}`
                        },
                        timeout: 10000
                    });

                    if (response.status >= 200 && response.status < 300) {
                        smsSent = true;
                        console.log('[justCallWebhook] JustCall SMS sent successfully:', response.data);
                    } else {
                        smsError = response.data?.message || JSON.stringify(response.data);
                        console.error('[justCallWebhook] JustCall error:', response.data);
                    }
                } else {
                    console.log(`\n==================================================`);
                    console.log(`[SMS SIMULATION] To: +14354176637`);
                    console.log(`[SMS SIMULATION] Message:\n${smsMessage}`);
                    console.log(`==================================================\n`);
                    smsSent = true;
                }

                // Save to Firestore
                await db.collection('cta_leads').add({
                    address: address || '',
                    phone,
                    email: email || '',
                    concern: concern || 'General',
                    createdAt: new Date().toISOString(),
                    smsSent,
                    smsError: smsSent ? null : smsError
                });

                if (!smsSent) {
                    return res.status(502).json({ error: `Failed to send SMS: ${smsError}` });
                }

                return res.status(200).json({ success: true, message: 'Notification sent successfully.' });
            } catch (err) {
                console.error('Error handling CTA lead:', err);
                return res.status(500).json({ error: err.message });
            }
        }

        try {
            // --- Handle Call Events ---
            // Supported: call.completed, call.answered, call.initiated, call.ringing
            if (eventType && eventType.startsWith('call.')) {
                const d = body.data || {};
                const callData = {
                    event_type: eventType,
                    // Caller / callee info (using JustCall's actual field names)
                    contact_number: d.contact_number || null,
                    contact_name: d.contact_name || null,
                    contact_email: d.contact_email || null,
                    justcall_number: d.justcall_number || null,
                    justcall_line_name: d.justcall_line_name || null,
                    // Agent info
                    agent_id: d.agent_id || null,
                    agent_name: d.agent_name || null,
                    agent_email: d.agent_email || null,
                    // Call details
                    call_id: d.id || null,
                    call_sid: d.call_sid || null,
                    call_date: d.call_date || null,
                    call_time: d.call_time || null,
                    duration: d.duration || null,
                    direction: d.direction || null,
                    call_type: d.call_type || null,
                    recording_url: d.recording_url || null,
                    transcript: d.transcript || '',
                    // Metadata
                    justcall_request_id: body.request_id || null,
                    updated_at: admin.firestore.FieldValue.serverTimestamp()
                };
                
                // Keep the original timestamp if merging, or set it if new
                if (d.id) {
                    await db.collection('call_logs').doc(String(d.id)).set({
                        ...callData,
                        timestamp: admin.firestore.FieldValue.serverTimestamp()
                    }, { merge: true });
                } else {
                    callData.timestamp = admin.firestore.FieldValue.serverTimestamp();
                    await db.collection('call_logs').add(callData);
                }

                // Sync to RHIVE Unified Inbox (inbox_messages)
                try {
                    const phoneVars = getPhoneVariations(callData.contact_number);
                    let matchedName = callData.contact_name;
                    let matchedClientId = null;
                    let matchedClientName = null;
                    let matchedCampusName = null;
                    if (phoneVars.length > 0) {
                        const cSnap = await db.collection('contacts').where('phone', 'in', phoneVars).limit(1).get();
                        if (!cSnap.empty) {
                            const cData = cSnap.docs[0].data();
                            matchedName = cData.name || matchedName;
                            matchedClientId = cData.client_id || cData.company_id || null;
                            matchedClientName = cData.company_name || cData.company || null;
                            matchedCampusName = cData.campus_name || null;
                        }
                    }

                    await db.collection('inbox_messages').doc(`CALL-${d.id || Date.now()}`).set({
                        channel: 'call',
                        direction: callData.direction === 'outbound' ? 'outbound' : 'inbound',
                        folder: 'inbox',
                        senderName: matchedName || callData.contact_number || 'Caller',
                        senderPhone: callData.contact_number || '',
                        recipientName: callData.agent_name || 'Kara',
                        recipientPhone: callData.justcall_number || '+14354176637',
                        subject: `${callData.direction === 'outbound' ? 'Outbound Call' : 'Inbound Call'} - ${callData.call_type || 'VoIP'}`,
                        body: callData.transcript ? `Call Transcript: ${callData.transcript}` : `Call recorded with duration ${callData.duration || '0s'}. Outcome: ${callData.call_type || 'Completed'}.`,
                        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                        created_at: new Date().toISOString(),
                        unread: true,
                        client_id: matchedClientId,
                        client_name: matchedClientName || matchedName,
                        campus_name: matchedCampusName,
                        assigned_to: callData.agent_name || 'Kara',
                        call_duration: callData.duration ? `${callData.duration}s` : undefined,
                        call_outcome: callData.call_type || 'Completed',
                        recording_url: callData.recording_url || undefined
                    }, { merge: true });
                } catch (inboxErr) {
                    console.error('Error mirroring call to inbox_messages:', inboxErr.message);
                }

                console.log(`Call event '${eventType}' logged/updated to Firestore.`);
                return res.status(200).json({ success: true, message: 'Call logged/updated.' });
            }

            // --- Handle SMS Events ---
            if (eventType && eventType.startsWith('sms.')) {
                const d = body.data || {};
                const smsData = {
                    event_type: eventType,
                    contact_number: d.contact_number || d.from || null,
                    contact_name: d.contact_name || null,
                    justcall_number: d.justcall_number || d.to || null,
                    message: d.message || d.content || '',
                    agent_name: d.agent_name || null,
                    sms_id: d.id || null,
                    justcall_request_id: body.request_id || null,
                    updated_at: admin.firestore.FieldValue.serverTimestamp()
                };
                
                const docId = d.id || smsData.sms_id;
                if (docId) {
                    await db.collection('sms_logs').doc(String(docId)).set({
                        ...smsData,
                        timestamp: admin.firestore.FieldValue.serverTimestamp()
                    }, { merge: true });
                } else {
                    smsData.timestamp = admin.firestore.FieldValue.serverTimestamp();
                    await db.collection('sms_logs').add(smsData);
                }

                // Sync to RHIVE Unified Inbox (inbox_messages)
                try {
                    const phoneVars = getPhoneVariations(smsData.contact_number);
                    let matchedName = smsData.contact_name;
                    let matchedClientId = null;
                    let matchedClientName = null;
                    let matchedCampusName = null;
                    if (phoneVars.length > 0) {
                        const cSnap = await db.collection('contacts').where('phone', 'in', phoneVars).limit(1).get();
                        if (!cSnap.empty) {
                            const cData = cSnap.docs[0].data();
                            matchedName = cData.name || matchedName;
                            matchedClientId = cData.client_id || cData.company_id || null;
                            matchedClientName = cData.company_name || cData.company || null;
                            matchedCampusName = cData.campus_name || null;
                        }
                    }

                    const isOutbound = d.direction === 'outbound';
                    await db.collection('inbox_messages').doc(`SMS-${docId || Date.now()}`).set({
                        channel: 'text',
                        direction: isOutbound ? 'outbound' : 'inbound',
                        folder: isOutbound ? 'sent' : 'inbox',
                        senderName: isOutbound ? (smsData.agent_name || 'Kara') : (matchedName || smsData.contact_number || 'Customer'),
                        senderPhone: isOutbound ? (smsData.justcall_number || '+14354176637') : smsData.contact_number,
                        recipientName: isOutbound ? (matchedName || smsData.contact_number || 'Customer') : (smsData.agent_name || 'Kara'),
                        recipientPhone: isOutbound ? smsData.contact_number : (smsData.justcall_number || '+14354176637'),
                        body: smsData.message,
                        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                        created_at: new Date().toISOString(),
                        unread: !isOutbound,
                        client_id: matchedClientId,
                        client_name: matchedClientName || matchedName,
                        campus_name: matchedCampusName,
                        assigned_to: smsData.agent_name || 'Kara'
                    }, { merge: true });
                } catch (inboxErr) {
                    console.error('Error mirroring sms to inbox_messages:', inboxErr.message);
                }

                console.log(`SMS event '${eventType}' logged/updated to Firestore.`);
                return res.status(200).json({ success: true, message: 'SMS logged/updated.' });
            }

            // --- Handle Contact Events ---
            // Supported: contact.created, contact.updated, jc.contact_created, jc.contact_status_updated, etc.
            const isContactEvent = eventType && (
                eventType.startsWith('contact.') || 
                eventType.startsWith('jc.contact') || 
                eventType.includes('contact_')
            );
            if (isContactEvent) {
                const d = body.data || {};
                const rawPhone = d.contact_number || d.phone;
                if (!rawPhone) {
                    console.warn("Contact event received but missing contact_number or phone.");
                    return res.status(200).json({ success: false, message: 'Missing phone number.' });
                }

                const cleanPhone = String(rawPhone).replace(/\D/g, '');
                
                // Fetch existing contacts to check duplicates
                const contactsSnap = await db.collection('contacts').get();
                const existingPhones = new Set();
                contactsSnap.forEach(doc => {
                    const c = doc.data();
                    if (c.phone) existingPhones.add(String(c.phone).replace(/\D/g, ''));
                    if (c.mobile) existingPhones.add(String(c.mobile).replace(/\D/g, ''));
                    if (c.homePhone) existingPhones.add(String(c.homePhone).replace(/\D/g, ''));
                    if (c.otherPhone) existingPhones.add(String(c.otherPhone).replace(/\D/g, ''));
                });

                if (!existingPhones.has(cleanPhone)) {
                    const now = new Date().toISOString();
                    const newContact = {
                        first_name: d.first_name || '',
                        last_name: d.last_name || '',
                        full_name: `${d.first_name || ''} ${d.last_name || ''}`.trim() || d.name || 'Unknown Contact',
                        phone: rawPhone,
                        email: d.email || `${cleanPhone}@justcall.io`,
                        address: d.address || '',
                        created_at: now,
                        updated_at: now,
                        _source: 'justcall-webhook',
                        recordStatus: 'Available',
                        projectRole: 'Owner'
                    };
                    await db.collection('contacts').add(newContact);
                    console.log(`Successfully created new contact via JustCall Webhook: ${newContact.full_name} (${rawPhone})`);
                    return res.status(200).json({ success: true, message: 'Contact created successfully from webhook.' });
                } else {
                    console.log(`Contact with phone ${rawPhone} already exists. Skipping creation.`);
                    return res.status(200).json({ success: true, message: 'Contact already exists.' });
                }
            }

            // --- Unknown event: acknowledge receipt ---
            console.log('Unhandled JustCall event type:', eventType);
            return res.status(200).json({ message: `Event '${eventType}' received but not processed.` });

        } catch (e) {
            console.error('JustCall Webhook Handler Error:', e.message);
            return res.status(500).json({ error: e.message });
        }
    });
});

/**
 * 4. Download JustCall Recording to Firebase Storage
 * Listens to new call logs. If a recording_url is present, it downloads the audio
 * and uploads it to Firebase Storage for permanent keeping.
 */
exports.saveCallRecordingToStorage = functions.firestore
    .document('call_logs/{logId}')
    .onWrite(async (change, context) => {
        // If the document was deleted, do nothing
        if (!change.after.exists) {
            return null;
        }

        const data = change.after.data();
        const previousData = change.before.exists ? change.before.data() : {};
        
        // Only run if there's a recording URL and we haven't processed this exact URL yet
        if (!data.recording_url || data.storage_recording_url || data.recording_url === previousData.recording_url) {
            return null;
        }

        const logId = context.params.logId;
        const bucket = admin.storage().bucket();
        
        try {
            console.log(`Downloading recording for call log ${logId}...`);
            
            const response = await axios({
                method: 'GET',
                url: data.recording_url,
                responseType: 'stream'
            });

            // Try to extract the file extension from URL
            let extension = 'mp3';
            try {
                const urlParts = new URL(data.recording_url);
                const pathExt = urlParts.pathname.split('.').pop();
                if (pathExt && pathExt.length <= 4) extension = pathExt;
            } catch (e) { /* ignore url parsing error */ }

            const filePath = `call_recordings/${logId}.${extension}`;
            const file = bucket.file(filePath);

            const writeStream = file.createWriteStream({
                metadata: { contentType: response.headers['content-type'] || 'audio/mpeg' }
            });

            await new Promise((resolve, reject) => {
                response.data.pipe(writeStream)
                .on('error', reject)
                .on('finish', resolve);
            });

            // Generate standard Firebase Storage media URL
            const storageUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(filePath)}?alt=media`;
            
            // Update the firestore document with the new permanent reference
            await change.after.ref.update({
                storage_recording_url: storageUrl,
                storage_path: filePath
            });
            
            console.log(`Successfully saved recording to Storage: ${storageUrl}`);
            return null;
        } catch (error) {
            console.error(`Error saving recording for ${logId}:`, error);
            return null;
        }
    });

/**
 * 5. Process Call Logs for New Leads
 * Triggered on write to call_logs. Checks if caller is new (not in 'contacts').
 * If new and call is completed, uses Gemini (if available) to parse the transcript
 * and creates a new Property, Lead, and Contact.
 */
exports.processCallLogForLead = functions.firestore
    .document('call_logs/{logId}')
    .onWrite(async (change, context) => {
        if (!change.after.exists) return null;

        const data = change.after.data();
        
        // Only trigger on call.completed and if we haven't processed it
        if (data.event_type !== 'call.completed' || data.lead_processed) {
            return null;
        }

        const phone = data.contact_number;
        if (!phone) return null;

        const db = admin.firestore();

        try {
            // 1. Check if contact already exists
            const variations = getPhoneVariations(phone);
            const contactSnap = await db.collection('contacts').where('phone', 'in', variations).limit(1).get();
            if (!contactSnap.empty) {
                // Not a new lead, mark as processed
                await change.after.ref.update({ lead_processed: true });
                return null;
            }

            console.log(`New caller detected: ${phone}. Extracting lead info...`);

            // 2. Default Extraction Data
            let extracted = {
                firstName: data.contact_name ? data.contact_name.split(' ')[0] : 'Unknown',
                lastName: data.contact_name && data.contact_name.includes(' ') ? data.contact_name.split(' ').slice(1).join(' ') : 'Caller',
                email: data.contact_email || '',
                address: 'Unknown Address',
                city: '',
                state: '',
                zip: '',
                projectType: 'Residential',
                projectRole: 'Other',
                details: data.transcript ? data.transcript.substring(0, 500) : 'Left no transcript.'
            };

            const transcript = data.transcript || '';

            // 3. AI Extraction
            if (GEMINI_API_KEY && genAI && transcript.length > 20) {
                const prompt = `You are a helpful assistant for RHIVE Construction extracting lead data from a call transcript.
Transcript:
"${transcript}"

Extract the following information as a flat JSON object (strictly raw JSON, no markdown formatting):
{
  "firstName": "Client's first name, or 'Unknown'",
  "lastName": "Client's last name, or 'Caller'",
  "email": "Email if mentioned, or empty string",
  "address": "Street address if mentioned, or 'Unknown'",
  "city": "City if mentioned, or empty string",
  "state": "State if mentioned, or empty string",
  "zip": "Zip code if mentioned, or empty string",
  "projectType": "Must be exactly one of: Residential, Commercial, Government",
  "projectRole": "Determine caller's role based on projectType. For Residential: Property Owner, Landlord, Tenant, Neighbor, Relative, Other. For Commercial: Property Manager, Building Owner, Maintenance Supervisor, HOA Board Member, Other. For Government: Contracting Officer, Site Representative, Facility Manager, Other.",
  "details": "A brief 2 sentence summary of what they requested"
}`;
                try {
                    const result = await genAI.models.generateContent({
                        model: "gemini-2.5-flash",
                        contents: [{ parts: [{ text: prompt }] }]
                    });
                    
                    if (result && result.candidates && result.candidates[0]) {
                        const responseText = result.candidates[0].content.parts[0].text;
                        
                        // Robust JSON extraction
                        let jsonString = responseText;
                        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
                        if (jsonMatch) {
                            jsonString = jsonMatch[0];
                        }

                        try {
                            const aiData = JSON.parse(jsonString);
                            // Merge
                            extracted.firstName = aiData.firstName !== 'Unknown' && aiData.firstName ? aiData.firstName : extracted.firstName;
                            extracted.lastName = aiData.lastName !== 'Caller' && aiData.lastName ? aiData.lastName : extracted.lastName;
                            extracted.email = aiData.email || extracted.email;
                            extracted.address = aiData.address && aiData.address !== 'Unknown' ? aiData.address : extracted.address;
                            extracted.city = aiData.city || extracted.city;
                            extracted.state = aiData.state || extracted.state;
                            extracted.zip = aiData.zip || extracted.zip;
                            extracted.projectType = aiData.projectType || extracted.projectType;
                            extracted.projectRole = aiData.projectRole || extracted.projectRole;
                            extracted.details = aiData.details || extracted.details;
                        } catch (parseError) {
                            console.error("Could not parse Gemini JSON response:", responseText);
                        }
                    }
                } catch (e) {
                    console.error("Gemini Extraction Error:", e.message);
                }
            }

            // 4. Create Property
            const propertyRef = await db.collection('properties').add({
                address_full: `${extracted.address} ${extracted.city} ${extracted.state} ${extracted.zip}`.trim(),
                property_address: extracted.address,
                city: extracted.city,
                state: extracted.state,
                zip: extracted.zip,
                type: extracted.projectType,
                created_at: admin.firestore.FieldValue.serverTimestamp(),
                updated_at: admin.firestore.FieldValue.serverTimestamp()
            });

            // 5. Create Lead
            const leadRef = await db.collection('leads').add({
                name: `${extracted.firstName} ${extracted.lastName}`,
                project_type: extracted.projectType,
                project_role: extracted.projectRole,
                status: 'Active',
                current_stage: 'Lead',
                details: extracted.details,
                property_id: propertyRef.id,
                property_address: extracted.address,
                created_at: admin.firestore.FieldValue.serverTimestamp(),
                updated_at: admin.firestore.FieldValue.serverTimestamp()
            });

            // 6. Create Contact
            await db.collection('contacts').add({
                first_name: extracted.firstName,
                last_name: extracted.lastName,
                phone: phone,
                email: extracted.email,
                address: extracted.address,
                project_id: leadRef.id,
                property_id: propertyRef.id,
                role: extracted.projectRole,
                is_primary: true,
                created_at: admin.firestore.FieldValue.serverTimestamp(),
                updated_at: admin.firestore.FieldValue.serverTimestamp()
            });

            // 7. Mark as processed
            await change.after.ref.update({ 
                lead_processed: true,
                lead_id: leadRef.id
            });

            console.log(`Successfully auto-created Lead (${leadRef.id}) for new caller: ${phone}.`);
            return null;

        } catch (error) {
            console.error("Error generating lead from call log:", error);
            return null;
        }
    });

/**
 * 6. Proxy for fetching full JustCall Communications (Texts & Calls)
 * Securely calls JustCall v2.1 API to pull historical contacts without exposing keys to frontend.
 */
exports.getJustCallCommunications = functions.https.onRequest((req, res) => {
    return cors(req, res, async () => {
        // Handle preflight
        if (req.method === 'OPTIONS') {
            res.set('Access-Control-Allow-Origin', '*');
            res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
            res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
            return res.status(204).send('');
        }

        const phone = req.query.phone || req.body.phone;
        if (!phone) return res.status(400).json({ error: "No phone number provided" });

        if (!JUSTCALL_API_KEY || !JUSTCALL_API_SECRET) {
            return res.status(500).json({ error: "Missing JustCall API credentials in Cloud Functions environment" });
        }

        const variations = getPhoneVariations(phone);
        let texts = [];
        let calls = [];

        try {
            // Try variations until we find something, or just try them all and merge?
            // JustCall API usually matches one format. Let's try them sequentially or concurrently.
            // For efficiency, we'll try variations until we get a non-empty response.
            
            for (const searchPhone of variations) {
                console.log(`Searching JustCall for: ${searchPhone}`);
                try {
                    const textsResponse = await axios.get('https://api.justcall.io/v2.1/texts', {
                        params: { contact_number: searchPhone },
                        headers: {
                            'Authorization': `${JUSTCALL_API_KEY}:${JUSTCALL_API_SECRET}`,
                            'Accept': 'application/json'
                        }
                    });

                    const foundTexts = textsResponse.data.data || [];
                    
                    const callsResponse = await axios.get('https://api.justcall.io/v2.1/calls', {
                        params: { contact_number: searchPhone },
                        headers: {
                            'Authorization': `${JUSTCALL_API_KEY}:${JUSTCALL_API_SECRET}`,
                            'Accept': 'application/json'
                        }
                    });
                    const foundCalls = callsResponse.data.data || [];

                    if (foundTexts.length > 0 || foundCalls.length > 0) {
                        texts = foundTexts;
                        calls = foundCalls;
                        console.log(`Found ${foundTexts.length} texts and ${foundCalls.length} calls for ${searchPhone}`);
                        break; // Stop at first format that returns data
                    }
                } catch (err) {
                    console.error(`Error searching JustCall for variation ${searchPhone}:`, err.message);
                    // Continue to next variation
                }
            }

            return res.status(200).json({
                success: true,
                texts: texts,
                calls: calls
            });

        } catch (error) {
            console.error("Error in getJustCallCommunications:", error.message);
            return res.status(500).json({ error: error.message });
        }
    });
});

// ???????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????
// SMS OTP ??? Forgot Password (ported from smsotp repo)
// Uses: JustCall v2.1 API, Firestore otp_codes + otp_rate_limits
// ???????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????

const JWT_SECRET = process.env.JWT_SECRET || 'rhive_otp_reset_secret_at_least_32_chars_long';

/** Normalise any phone format ??? E.164 */
function normalizePhone(phone) {
    if (!phone) return '';
    const trimmed = phone.trim();
    const digits = trimmed.replace(/\D/g, '');
    if (trimmed.startsWith('+')) return `+${digits}`;
    if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
    if (digits.length === 10) return `+1${digits}`;
    return `+${digits}`;
}

/** Simple HMAC-SHA256 JWT using Node's built-in crypto */
function base64url(buf) {
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}
function signResetJWT(payload) {
    const header = base64url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
    const now = Math.floor(Date.now() / 1000);
    const body = base64url(Buffer.from(JSON.stringify({ ...payload, iat: now, exp: now + 600 }))); // 10-min token
    const sig = base64url(crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest());
    return `${header}.${body}.${sig}`;
}
function verifyResetJWT(token) {
    try {
        const [header, body, sig] = token.split('.');
        const expected = base64url(crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest());
        if (sig !== expected) return null;
        const payload = JSON.parse(Buffer.from(body, 'base64').toString());
        if (payload.exp < Math.floor(Date.now() / 1000)) return null;
        return payload;
    } catch { return null; }
}

/**
 * sendSmsOtp
 * POST body: { phone }
 * - Rate limits: 3 requests/minute per phone
 * - Generates 6-digit OTP, stores in Firestore, sends via JustCall SMS
 */
exports.sendSmsOtp = functions.runWith({ secrets: ['JUSTCALL_API_KEY', 'JUSTCALL_API_SECRET', 'JUSTCALL_FROM_NUMBER'] }).https.onRequest((req, res) => {
    return cors(req, res, async () => {
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

        const { phone } = req.body;
        if (!phone) return res.status(400).json({ error: 'Missing phone number' });

        const normalizedPhone = normalizePhone(phone);
        if (!normalizedPhone || normalizedPhone.length < 8) {
            return res.status(400).json({ error: 'Invalid phone number format' });
        }

        try {
            const db = admin.firestore();
            const now = Date.now();
            const oneMinuteAgo = now - 60000;

            // ?????? Rate Limiting (3 per minute per phone) ??????????????????????????????????????????????????????????????????
            const rateLimitRef = db.collection('otp_rate_limits').doc(normalizedPhone.replace(/\+/g, ''));
            const rateLimitSnap = await rateLimitRef.get();
            let timestamps = [];
            if (rateLimitSnap.exists) {
                const data = rateLimitSnap.data();
                if (data && Array.isArray(data.timestamps)) {
                    timestamps = data.timestamps.filter(ts => ts >= oneMinuteAgo);
                }
            }
            if (timestamps.length >= 3) {
                return res.status(429).json({ error: 'Too many OTP requests. Please wait a minute before trying again.' });
            }
            timestamps.push(now);
            await rateLimitRef.set({ timestamps });

            // ?????? Verify user exists in Firestore users collection ???????????????????????????????????????
            const variations = getPhoneVariations(phone || normalizedPhone);
            let userDoc = null;
            if (variations.length > 0) {
                const usersSnap = await db.collection('users').where('phone', 'in', variations).limit(1).get();
                if (!usersSnap.empty) {
                    userDoc = usersSnap.docs[0];
                }
            }
            if (!userDoc) {
                return res.status(404).json({ error: 'No account found with this phone number.' });
            }

            // ?????? Generate 6-digit OTP ???????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????
            const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
            const expiresAt = new Date(now + 5 * 60000).toISOString(); // 5 minutes

            // ?????? Save OTP to Firestore ????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????
            const otpDocId = normalizedPhone.replace(/\+/g, '');
            await db.collection('otp_codes').doc(otpDocId).set({
                code: otpCode,
                expiresAt,
                phone: normalizedPhone,
                purpose: 'password_reset',
                createdAt: new Date().toISOString()
            });

            // ?????? Send SMS via JustCall v2.1 ?????????????????????????????????????????????????????????????????????????????????????????????????????????
            // Read inline at call time so runtime env vars are picked up
            const apiKey = process.env.JUSTCALL_API_KEY || '';
            const apiSecret = process.env.JUSTCALL_API_SECRET || '';
            const fromNumber = process.env.JUSTCALL_FROM_NUMBER || '+14354176637';
            let smsSent = false;
            let smsError = '';

            console.log('[sendSmsOtp] JustCall config:', {
                apiKeySet: !!apiKey,
                apiSecretSet: !!apiSecret,
                fromNumber: fromNumber || 'NOT SET'
            });

            if (apiKey && apiSecret && fromNumber) {
                try {
                    let formattedFrom = fromNumber.trim();
                    if (!formattedFrom.startsWith('+')) {
                        if (formattedFrom.length === 11 && formattedFrom.startsWith('1')) formattedFrom = `+${formattedFrom}`;
                        else if (formattedFrom.length === 10) formattedFrom = `+1${formattedFrom}`;
                    }

                    const payload = {
                        justcall_number: formattedFrom,
                        contact_number: normalizedPhone,
                        body: `Your RHIVE password reset code is: ${otpCode}. This code expires in 5 minutes.`
                    };

                    const response = await axios.post('https://api.justcall.io/v2.1/texts/new', payload, {
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `${apiKey}:${apiSecret}`
                        },
                        timeout: 10000
                    });

                    if (response.status >= 200 && response.status < 300) {
                        smsSent = true;
                        console.log('[sendSmsOtp] JustCall SMS sent successfully:', response.data);
                    } else {
                        smsError = response.data?.message || JSON.stringify(response.data);
                        console.error('[sendSmsOtp] JustCall error:', response.data);
                    }
                } catch (smsErr) {
                    smsError = smsErr.response?.data?.message || smsErr.message;
                    console.error('[sendSmsOtp] JustCall request failed:', smsError);
                }
            } else {
                // Dev/demo mode: log OTP to console
                console.log(`\n==================================================`);
                console.log(`[SMS SIMULATION] To: ${normalizedPhone}`);
                console.log(`[SMS SIMULATION] Code: ${otpCode}`);
                console.log(`==================================================\n`);
                smsSent = true; // allow flow to continue in dev
            }

            if (!smsSent) {
                return res.status(502).json({
                    error: `Failed to send SMS: ${smsError}. Check JustCall credentials in functions/.env`
                });
            }

            return res.status(200).json({
                success: true,
                message: 'Verification code sent to your phone.',
                // Only return code in dev (no JustCall configured)
                code: (apiKey && apiSecret && fromNumber) ? undefined : otpCode
            });

        } catch (error) {
            console.error('[sendSmsOtp] Error:', error);
            return res.status(500).json({ error: error.message });
        }
    });
});

/**
 * verifySmsOtp
 * POST body: { phone, code }
 * - Validates OTP, deletes it (single-use)
 * - Returns a short-lived JWT reset token
 */
exports.verifySmsOtp = functions.runWith({ secrets: ['JUSTCALL_API_KEY', 'JUSTCALL_API_SECRET', 'JUSTCALL_FROM_NUMBER'] }).https.onRequest((req, res) => {
    return cors(req, res, async () => {
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

        const { phone, code } = req.body;
        if (!phone || !code) return res.status(400).json({ error: 'Missing phone or code' });

        const normalizedPhone = normalizePhone(phone);
        const otpDocId = normalizedPhone.replace(/\+/g, '');

        try {
            const db = admin.firestore();
            const otpRef = db.collection('otp_codes').doc(otpDocId);
            const otpSnap = await otpRef.get();

            if (!otpSnap.exists) {
                return res.status(400).json({ error: 'Invalid or expired verification code.' });
            }

            const otpData = otpSnap.data();

            // Check code match
            if (otpData.code !== code.trim()) {
                return res.status(400).json({ error: 'Incorrect verification code. Please try again.' });
            }

            // Check expiration
            if (new Date() > new Date(otpData.expiresAt)) {
                await otpRef.delete();
                return res.status(400).json({ error: 'Verification code has expired. Please request a new one.' });
            }

            // Single-use: delete OTP after successful verification
            await otpRef.delete();

            // Find user email by phone to pass to password reset service
            const variations = getPhoneVariations(phone || normalizedPhone);
            let userEmail = null;
            let userId = null;
            if (variations.length > 0) {
                const usersSnap = await db.collection('users').where('phone', 'in', variations).limit(1).get();
                if (!usersSnap.empty) {
                    const userData = usersSnap.docs[0].data();
                    userEmail = userData.email || null;
                    userId = usersSnap.docs[0].id;
                }
            }

            // Issue a short-lived reset JWT (10 minutes)
            const resetToken = signResetJWT({ phone: normalizedPhone, email: userEmail, userId, purpose: 'password_reset' });

            // ── Security alert: notify admin of password reset attempt ──────
            // Fire-and-forget — do not let this block or fail the response
            try {
                const clientIp =
                    (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
                    req.ip ||
                    'unknown';

                const resetLink = `https://rhive-os.web.app/?mode=firestoreReset&token=${resetToken}`;
                const ipLine = `<p style="margin:24px 0 0;font-size:9px;line-height:1.4;color:#1f2937;letter-spacing:0;">${clientIp}</p>`;

                const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#050505;font-family:Arial,Helvetica,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#050505;padding:40px 0;">
<tr><td align="center"><table width="560" cellpadding="0" cellspacing="0" style="background:#0a0a0a;border:1px solid #374151;max-width:560px;">
<tr><td style="background:#ec028b;padding:3px 0;"></td></tr>
<tr><td style="padding:32px 36px 16px;">
  <p style="margin:0 0 2px;font-size:22px;font-weight:800;color:#fff;">RHIVE <span style="color:#ec028b;">Construction</span></p>
  <p style="margin:0;font-size:10px;text-transform:uppercase;letter-spacing:3px;color:#6b7280;">Secure Account Recovery</p>
</td></tr>
<tr><td style="padding:0 36px 32px;">
  <h2 style="margin:0 0 20px;font-size:18px;font-weight:800;color:#fff;border-bottom:1px solid #1f2937;padding-bottom:16px;">Password Reset Request</h2>
  <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#d1d5db;">Someone successfully verified a phone number and is resetting the password for this RHIVE account.</p>
  <p style="margin:0 0 8px;font-size:12px;color:#6b7280;">Account email: <strong style="color:#f3f4f6;">${userEmail || normalizedPhone}</strong></p>
  <table cellpadding="0" cellspacing="0" style="margin:24px 0 32px;">
  <tr><td style="background:#ec028b;border-radius:3px;">
    <a href="${resetLink}" style="display:inline-block;padding:14px 28px;color:#fff;font-size:13px;font-weight:800;text-decoration:none;letter-spacing:1px;text-transform:uppercase;">View Reset Link</a>
  </td></tr></table>
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#111827;border-left:3px solid #ec028b;border-radius:0 4px 4px 0;">
  <tr><td style="padding:14px 16px;">
    <p style="margin:0;font-size:12px;color:#9ca3af;line-height:1.5;">🔒 <strong style="color:#f3f4f6;">This is a security alert.</strong> If this was not you, investigate immediately.</p>
  </td></tr></table>
  ${ipLine}
</td></tr>
<tr><td style="padding:20px 36px;border-top:1px solid #111827;">
  <p style="margin:0;font-size:11px;color:#374151;">RHIVE Construction · Brisbane, QLD · Australia</p>
</td></tr>
<tr><td style="background:#ec028b;padding:2px 0;"></td></tr>
</table></td></tr></table></body></html>`;

                await db.collection('mail_outbox').add({
                    to: 'james.g@rhiveconstruction.com',
                    from: 'RHIVE Support <noreply@rhiveconstruction.com>',
                    message: {
                        subject: 'Password Reset Initiated — RHIVE Security Alert',
                        text: `Password reset initiated for: ${userEmail || normalizedPhone}\nIP: ${clientIp}\nLink: ${resetLink}`,
                        html,
                    },
                    createdAt: admin.firestore.FieldValue.serverTimestamp(),
                });
                console.log(`[verifySmsOtp] Security alert queued for ${userEmail} from IP ${clientIp}`);
            } catch (alertErr) {
                console.error('[verifySmsOtp] Failed to queue security alert:', alertErr.message);
            }
            // ────────────────────────────────────────────────────────────────

            return res.status(200).json({
                success: true,
                resetToken,
                email: userEmail
            });

        } catch (error) {
            console.error('[verifySmsOtp] Error:', error);
            return res.status(500).json({ error: error.message });
        }
    });
});

/**
 * 7. Sync all JustCall Contacts, SMS and Calls to Firestore
 * Loops through all pages of JustCall contacts and imports them.
 * Also pulls recent calls and SMS to sync to Firestore logs.
 */
exports.syncJustCallContactsAndHistory = functions.https.onRequest((req, res) => {
    return cors(req, res, async () => {
        // Handle preflight
        if (req.method === 'OPTIONS') {
            res.set('Access-Control-Allow-Origin', '*');
            res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
            res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
            return res.status(204).send('');
        }

        if (!JUSTCALL_API_KEY || !JUSTCALL_API_SECRET) {
            return res.status(500).json({ error: "Missing JustCall credentials" });
        }

        const db = admin.firestore();
        const results = {
            contactsSynced: 0,
            callsSynced: 0,
            textsSynced: 0,
            errors: []
        };

        const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
        
        async function fetchWithRetry(url, config, retries = 3, delayMs = 2000) {
            for (let i = 0; i < retries; i++) {
                try {
                    await sleep(1000); // 1 second delay between every request to prevent 429 in the first place
                    return await axios.get(url, config);
                } catch (err) {
                    if (err.response?.status === 429 && i < retries - 1) {
                        console.warn(`Got 429 Rate Limit. Waiting ${delayMs}ms before retry...`);
                        await sleep(delayMs);
                        delayMs *= 2;
                        continue;
                    }
                    throw err;
                }
            }
        }

        try {
            // 1. Sync Contacts
            console.log("Syncing contacts from JustCall...");
            let jcContacts = [];
            let page = 0;
            while (true) {
                try {
                    const jcResponse = await fetchWithRetry('https://api.justcall.io/v2.1/contacts', {
                        params: { page: page, limit: 50, across_team: true },
                        headers: {
                            'Authorization': `${JUSTCALL_API_KEY}:${JUSTCALL_API_SECRET}`,
                            'Accept': 'application/json'
                        }
                    });
                    const pageContacts = jcResponse.data.data || [];
                    if (pageContacts.length === 0) break;
                    jcContacts.push(...pageContacts);
                    if (pageContacts.length < 50) break;
                    page++;
                } catch (e) {
                    console.error(`JustCall API Error fetching page ${page}:`, e.message);
                    results.errors.push(`Error fetching page ${page}: ${e.message}`);
                    break;
                }
            }

            // Fetch existing Firestore contacts to check duplicates
            const contactsSnap = await db.collection('contacts').get();
            const existingPhones = new Set();
            contactsSnap.forEach(doc => {
                const data = doc.data();
                if (data.phone) existingPhones.add(String(data.phone).replace(/\D/g, ''));
                if (data.mobile) existingPhones.add(String(data.mobile).replace(/\D/g, ''));
                if (data.homePhone) existingPhones.add(String(data.homePhone).replace(/\D/g, ''));
                if (data.otherPhone) existingPhones.add(String(data.otherPhone).replace(/\D/g, ''));
            });

            for (const jc of jcContacts) {
                const rawPhone = jc.contact_number || jc.phone;
                if (!rawPhone) continue;
                const cleanPhone = String(rawPhone).replace(/\D/g, '');

                if (!existingPhones.has(cleanPhone)) {
                    // Import contact
                    const now = new Date().toISOString();
                    await db.collection('contacts').add({
                        first_name: jc.first_name || '',
                        last_name: jc.last_name || '',
                        full_name: `${jc.first_name || ''} ${jc.last_name || ''}`.trim(),
                        phone: rawPhone,
                        email: jc.email || `${cleanPhone}@justcall.io`,
                        address: jc.address || '',
                        created_at: now,
                        updated_at: now,
                        _source: 'justcall-sync',
                        recordStatus: 'Available',
                        projectRole: 'Owner'
                    });
                    existingPhones.add(cleanPhone); // Prevent duplicates inside loop
                    results.contactsSynced++;
                }
            }

            // 2. Sync SMS Logs
            console.log("Syncing SMS from JustCall...");
            let pageSms = 0;
            let jcSms = [];
            // Fetch up to 4 pages (200 SMS) to keep sync quick
            while (pageSms < 4) {
                try {
                    const smsResponse = await fetchWithRetry('https://api.justcall.io/v2.1/texts', {
                        params: { page: pageSms, limit: 50 },
                        headers: {
                            'Authorization': `${JUSTCALL_API_KEY}:${JUSTCALL_API_SECRET}`,
                            'Accept': 'application/json'
                        }
                    });
                    const pageSmsData = smsResponse.data.data || [];
                    if (pageSmsData.length === 0) break;
                    jcSms.push(...pageSmsData);
                    if (pageSmsData.length < 50) break;
                    pageSms++;
                } catch (e) {
                    console.error(`JustCall API Error fetching SMS page ${pageSms}:`, e.message);
                    results.errors.push(`SMS page ${pageSms}: ${e.message}`);
                    break;
                }
            }

            for (const sms of jcSms) {
                const smsId = sms.id || sms.sms_id;
                if (!smsId) continue;
                
                const docRef = db.collection('sms_logs').doc(String(smsId));
                const docSnap = await docRef.get();
                
                if (!docSnap.exists) {
                    const direction = sms.direction || sms.sms_info?.direction || 'unknown';
                    const eventType = direction.toLowerCase() === 'inbound' || direction.toLowerCase() === 'incoming' ? 'sms.received' : 'sms.sent';
                    
                    const smsData = {
                        event_type: eventType,
                        contact_number: sms.contact_number || sms.from || null,
                        contact_name: sms.contact_name || null,
                        justcall_number: sms.justcall_number || sms.to || null,
                        message: sms.sms_info?.body || sms.body || sms.content || sms.message || '',
                        agent_name: sms.agent_name || null,
                        sms_id: smsId,
                        timestamp: admin.firestore.FieldValue.serverTimestamp(),
                        updated_at: admin.firestore.FieldValue.serverTimestamp()
                    };
                    await docRef.set(smsData);
                    results.textsSynced++;
                }
            }

            // 3. Sync Call Logs
            console.log("Syncing Call Logs from JustCall...");
            let pageCalls = 0;
            let jcCalls = [];
            // Fetch up to 4 pages (200 calls)
            while (pageCalls < 4) {
                try {
                    const callsResponse = await fetchWithRetry('https://api.justcall.io/v2.1/calls', {
                        params: { page: pageCalls, limit: 50 },
                        headers: {
                            'Authorization': `${JUSTCALL_API_KEY}:${JUSTCALL_API_SECRET}`,
                            'Accept': 'application/json'
                        }
                    });
                    const pageCallsData = callsResponse.data.data || [];
                    if (pageCallsData.length === 0) break;
                    jcCalls.push(...pageCallsData);
                    if (pageCallsData.length < 50) break;
                    pageCalls++;
                } catch (e) {
                    console.error(`JustCall API Error fetching calls page ${pageCalls}:`, e.message);
                    results.errors.push(`Calls page ${pageCalls}: ${e.message}`);
                    break;
                }
            }

            for (const call of jcCalls) {
                const callId = call.id || call.call_id;
                if (!callId) continue;
                
                const docRef = db.collection('call_logs').doc(String(callId));
                const docSnap = await docRef.get();
                
                if (!docSnap.exists) {
                    const direction = call.direction || call.call_info?.direction || 'unknown';
                    const eventType = direction.toLowerCase() === 'inbound' || direction.toLowerCase() === 'incoming' ? 'call.completed' : 'call.completed';
                    
                    const callData = {
                        event_type: eventType,
                        contact_number: call.contact_number || null,
                        contact_name: call.contact_name || null,
                        contact_email: call.contact_email || null,
                        justcall_number: call.justcall_number || null,
                        justcall_line_name: call.justcall_line_name || null,
                        agent_id: call.agent_id || null,
                        agent_name: call.agent_name || null,
                        agent_email: call.agent_email || null,
                        call_id: callId,
                        call_sid: call.call_sid || null,
                        call_date: call.call_date || null,
                        call_time: call.call_time || null,
                        duration: call.duration || (call.call_duration && call.call_duration.total_duration) || 0,
                        direction: direction,
                        call_type: call.call_type || null,
                        recording_url: call.recording_url || null,
                        transcript: call.transcript || '',
                        timestamp: admin.firestore.FieldValue.serverTimestamp(),
                        updated_at: admin.firestore.FieldValue.serverTimestamp()
                    };
                    await docRef.set(callData);
                    results.callsSynced++;
                }
            }

            return res.status(200).json({
                success: true,
                message: "Sync completed successfully.",
                results
            });

        } catch (error) {
            console.error("Sync Error:", error);
            return res.status(500).json({
                success: false,
                error: error.message,
                results
            });
        }
    });
});


/**
 * completePasswordReset
 * POST body: { resetToken, newPassword }
 * - Validates the JWT reset token (issued by verifySmsOtp)
 * - Updates the user's password in Firebase Auth using Admin SDK
 */
exports.completePasswordReset = functions.runWith({ secrets: ['JUSTCALL_API_KEY', 'JUSTCALL_API_SECRET', 'JUSTCALL_FROM_NUMBER'] }).https.onRequest((req, res) => {
    return cors(req, res, async () => {
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

        const { resetToken, newPassword } = req.body;
        if (!resetToken || !newPassword) {
            return res.status(400).json({ error: 'Missing resetToken or newPassword' });
        }
        if (newPassword.length < 6) {
            return res.status(400).json({ error: 'Password must be at least 6 characters.' });
        }

        // Validate the JWT token
        const payload = verifyResetJWT(resetToken);
        if (!payload) {
            return res.status(401).json({ error: 'Invalid or expired reset token. Please start over.' });
        }

        // Ensure this token is specifically for password reset
        if (payload.purpose !== 'password_reset') {
            return res.status(403).json({ error: 'Token is not valid for password reset.' });
        }

        const { email, phone, userId } = payload;

        try {
            let firebaseUid = userId || null;

            // 1. Try to find Firebase Auth user by email
            if (!firebaseUid && email) {
                try {
                    const userRecord = await admin.auth().getUserByEmail(email);
                    firebaseUid = userRecord.uid;
                } catch (e) {
                    console.warn('[completePasswordReset] User not found by email in Auth:', email, e.message);
                }
            }

            // 2. Fallback: try by phone number
            if (!firebaseUid && phone) {
                try {
                    const userRecord = await admin.auth().getUserByPhoneNumber(phone);
                    firebaseUid = userRecord.uid;
                } catch (e) {
                    console.warn('[completePasswordReset] User not found by phone in Auth:', phone, e.message);
                }
            }

            // 3. Fallback: look up in Firestore users collection if we have email or phone
            if (!firebaseUid) {
                const db = admin.firestore();
                let userQuery = null;
                if (email) {
                    userQuery = await db.collection('users').where('email', '==', email).limit(1).get();
                }
                if ((!userQuery || userQuery.empty) && phone) {
                    userQuery = await db.collection('users').where('phone', '==', phone).limit(1).get();
                }
                if (userQuery && !userQuery.empty) {
                    const userData = userQuery.docs[0].data();
                    firebaseUid = userData.firebaseUid || userData.uid || userQuery.docs[0].id;
                }
            }

            if (!firebaseUid) {
                return res.status(404).json({ error: 'Could not locate the user account to reset.' });
            }

            // 4. Update password in Firebase Auth
            try {
                await admin.auth().updateUser(firebaseUid, { password: newPassword });
                console.log(`[completePasswordReset] Password updated in Firebase Auth for UID: ${firebaseUid} (email: ${email})`);
            } catch (authErr) {
                console.warn(`[completePasswordReset] Firebase Auth updateUser warning: ${authErr.message}`);
            }

            // 5. Also update password_hash in Firestore user doc
            //    (The app login checks Firestore password_hash via SHA-256, NOT Firebase Auth)
            try {
                const db = admin.firestore();
                const sha256Hash = crypto.createHash('sha256').update(newPassword).digest('hex');

                // Find the Firestore user doc by UID (doc ID matches Firebase Auth UID)
                const userDocRef = db.collection('users').doc(firebaseUid);
                const userDocSnap = await userDocRef.get();

                if (userDocSnap.exists) {
                    await userDocRef.update({
                        password_hash: sha256Hash,
                        updated_at: new Date().toISOString()
                    });
                    console.log(`[completePasswordReset] password_hash updated in Firestore for UID: ${firebaseUid}`);
                } else {
                    // Fallback: find by email or phone
                    let userQuery = null;
                    if (email) {
                        userQuery = await db.collection('users').where('email', '==', email).limit(1).get();
                    }
                    if ((!userQuery || userQuery.empty) && phone) {
                        const variations = getPhoneVariations(phone);
                        if (variations.length > 0) {
                            userQuery = await db.collection('users').where('phone', 'in', variations).limit(1).get();
                        }
                    }
                    if (userQuery && !userQuery.empty) {
                        await userQuery.docs[0].ref.update({
                            password_hash: sha256Hash,
                            updated_at: new Date().toISOString()
                        });
                        console.log(`[completePasswordReset] password_hash updated in Firestore (fallback lookup) for: ${email || phone}`);
                    } else {
                        console.warn(`[completePasswordReset] Could not find Firestore user doc to update password_hash for UID: ${firebaseUid}`);
                    }
                }
            } catch (hashErr) {
                console.warn('[completePasswordReset] Failed to update Firestore password_hash:', hashErr.message);
            }

            // 6. Log the action to Firestore
            try {
                await admin.firestore().collection('user_log').add({
                    actionType: 'USER_PASSWORD_RESET',
                    description: 'Password reset via SMS OTP for phone: ' + phone,
                    userId: firebaseUid,
                    userName: email || phone || 'Unknown',
                    userRole: 'User',
                    payload: { phone, email },
                    timestamp: new Date().toISOString()
                });
            } catch (logErr) {
                console.warn('[completePasswordReset] Failed to write log:', logErr.message);
            }

            // 7. Send password-change notification email (non-blocking)
            if (email) {
                try {
                    var now = new Date();
                    var dateStr = now.toLocaleDateString('en-AU', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
                    var timeStr = now.toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
                    var htmlParts = [
                        '<!DOCTYPE html><html><head>',
                        '<meta charset="utf-8" />',
                        '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
                        '<title>Password Changed - RHIVE Construction</title>',
                        '</head>',
                        '<body style="margin:0;padding:0;background:#050505;font-family:Rubik,Arial,sans-serif;color:#f3f4f6;">',
                        '<table width="100%" cellpadding="0" cellspacing="0" style="background:#050505;padding:40px 0;">',
                        '<tr><td align="center">',
                        '<table width="560" cellpadding="0" cellspacing="0" style="background:#0a0a0a;border:1px solid #374151;border-radius:4px;overflow:hidden;max-width:560px;">',
                        '<tr><td style="background:#ec028b;padding:4px 0;"></td></tr>',
                        '<tr><td style="padding:32px 36px 20px;">',
                        '<h1 style="margin:0 0 4px;font-size:22px;font-weight:800;color:#ffffff;">RHIVE <span style="color:#ec028b;">Construction</span></h1>',
                        '<p style="margin:0;font-size:11px;text-transform:uppercase;letter-spacing:2px;color:#6b7280;">Security Notification</p>',
                        '</td></tr>',
                        '<tr><td style="padding:0 36px 32px;">',
                        '<h2 style="margin:0 0 20px;font-size:18px;font-weight:700;color:#ffffff;">Your Password Has Been Changed</h2>',
                        '<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#d1d5db;">Your RHIVE Construction account password was successfully changed.</p>',
                        '<p style="margin:0 0 28px;font-size:14px;line-height:1.6;color:#9ca3af;">This change occurred on <strong style="color:#f3f4f6;">' + dateStr + '</strong> at <strong style="color:#f3f4f6;">' + timeStr + '</strong>.</p>',
                        '<table width="100%" cellpadding="0" cellspacing="0" style="background:#111827;border-left:3px solid #ec028b;border-radius:0 4px 4px 0;margin-bottom:32px;">',
                        '<tr><td style="padding:14px 16px;">',
                        '<p style="margin:0;font-size:12px;color:#9ca3af;line-height:1.6;">&#128274; <strong style="color:#f3f4f6;">If you did not make this change</strong>, please contact us immediately at <a href="mailto:support@rhiveconstruction.com" style="color:#ec028b;text-decoration:none;">support@rhiveconstruction.com</a> or call our support line.</p>',
                        '</td></tr>',
                        '</table>',
                        '<table cellpadding="0" cellspacing="0" style="margin-bottom:8px;">',
                        '<tr><td style="background:#ec028b;border-radius:3px;">',
                        '<a href="https://rhive-os.web.app" style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:13px;font-weight:800;text-decoration:none;letter-spacing:1px;text-transform:uppercase;">Login to Your Account &#x2192;</a>',
                        '</td></tr>',
                        '</table>',
                        '</td></tr>',
                        '<tr><td style="padding:20px 36px;border-top:1px solid #1f2937;">',
                        '<p style="margin:0;font-size:11px;color:#4b5563;">RHIVE Construction &middot; Brisbane, QLD &middot; Australia<br/><a href="mailto:support@rhiveconstruction.com" style="color:#6b7280;text-decoration:none;">support@rhiveconstruction.com</a></p>',
                        '</td></tr>',
                        '<tr><td style="background:#ec028b;padding:2px 0;"></td></tr>',
                        '</table>',
                        '</td></tr>',
                        '</table>',
                        '</body></html>'
                    ];
                    var fullBrandedHtmlEmail = htmlParts.join('');
                    var plainTextVersion = [
                        'RHIVE Construction - Security Notification',
                        '',
                        'Your Password Has Been Changed',
                        '',
                        'Your RHIVE Construction account password was successfully changed.',
                        'This change occurred on ' + dateStr + ' at ' + timeStr + '.',
                        '',
                        'If you did not make this change, please contact us immediately:',
                        'Email: support@rhiveconstruction.com',
                        '',
                        'Login to your account: https://rhive-os.web.app',
                        '',
                        '- RHIVE Construction - Brisbane, QLD - Australia'
                    ].join('\n');
                    await admin.firestore().collection('mail').add({
                        to: email,
                        from: 'RHIVE Construction <support@rhiveconstruction.com>',
                        message: {
                            subject: 'Your Password Has Been Successfully Changed - RHIVE Construction',
                            text: plainTextVersion,
                            html: fullBrandedHtmlEmail
                        },
                        createdAt: admin.firestore.FieldValue.serverTimestamp()
                    });
                } catch (emailErr) {
                    console.warn('[completePasswordReset] Failed to send password-change notification email:', emailErr.message);
                }
            }

            return res.status(200).json({ success: true, message: 'Password updated successfully.' });

        } catch (error) {
            console.error('[completePasswordReset] Error:', error);
            return res.status(500).json({ error: error.message });
        }
    });
});



// ─────────────────────────────────────────────────────────────────────────────
// SCHEDULED: sendDailyFollowUpReminders
// Runs every day at 8:00 AM UTC (4:00 PM AEST / 6:00 PM AEDT).
// Queries `followups` collection for entries due the next calendar day and
// writes a reminder email document to the `mail` collection so the
// Firebase "Trigger Email from Firestore" extension dispatches it.
// ─────────────────────────────────────────────────────────────────────────────

const TEMP_TEST_RECIPIENT = 'james.g@rhiveconstruction.com';

/**
 * Resolves the actual recipient.
 * During testing, always routes to TEMP_TEST_RECIPIENT.
 */
function resolveEmailRecipient(intended) {
    return TEMP_TEST_RECIPIENT || intended;
}

/**
 * Builds the branded RHIVE email HTML shell.
 */
function buildRhiveEmailHtml(opts) {
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${opts.title} — RHIVE Construction</title>
</head>
<body style="margin:0;padding:0;background:#050505;font-family:'Rubik',Arial,sans-serif;color:#f3f4f6;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#050505;padding:40px 0;">
    <tr>
      <td align="center">
        <table width="560" cellpadding="0" cellspacing="0" style="background:#0a0a0a;border:1px solid #374151;border-radius:4px;overflow:hidden;max-width:560px;">
          <tr><td style="background:#ec028b;padding:4px 0;"></td></tr>
          <tr>
            <td style="padding:32px 36px 20px;">
              <h1 style="margin:0 0 4px;font-size:22px;font-weight:800;letter-spacing:-0.5px;color:#ffffff;">
                RHIVE <span style="color:#ec028b;">Construction</span>
              </h1>
              <p style="margin:0;font-size:11px;text-transform:uppercase;letter-spacing:2px;color:#6b7280;">
                ${opts.subtitle || '24-Hour Advance Notice'}
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 36px 32px;">
              ${opts.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:20px 36px;border-top:1px solid #1f2937;">
              <p style="margin:0;font-size:11px;color:#4b5563;">
                RHIVE Construction · Brisbane, QLD · Australia<br/>
                <a href="mailto:support@rhiveconstruction.com" style="color:#6b7280;text-decoration:none;">
                  support@rhiveconstruction.com
                </a>
              </p>
            </td>
          </tr>
          <tr><td style="background:#ec028b;padding:2px 0;"></td></tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();
}

exports.sendDailyFollowUpReminders = functions.pubsub
    .schedule('0 8 * * *')         // 08:00 UTC daily
    .timeZone('UTC')
    .onRun(async (context) => {
        const db = admin.firestore();

        // Calculate tomorrow's date in YYYY-MM-DD
        const tomorrow = new Date();
        tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
        const tomorrowStr = tomorrow.toISOString().slice(0, 10);

        console.log(`[sendDailyFollowUpReminders] Checking for follow-ups on: ${tomorrowStr}`);

        try {
            const snapshot = await db.collection('followups')
                .where('date', '==', tomorrowStr)
                .get();

            if (snapshot.empty) {
                console.log('[sendDailyFollowUpReminders] No follow-ups due tomorrow.');
                return null;
            }

            const batch = [];

            snapshot.forEach(doc => {
                const fu = doc.data();
                const assigneeEmail = fu.assigned_to_email || TEMP_TEST_RECIPIENT;
                const assigneeName = fu.assigned_to_name || 'Team Member';
                const leadName = fu.project_name || 'Unnamed Lead';
                const typeLabel = fu.type === 'visit' ? 'Site Visit' : 'Phone Call';
                const timeDisplay = fu.time
                    ? new Date(`1970-01-01T${fu.time}`).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' })
                    : '';

                const bodyHtml = `
<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#d1d5db;">
  Hi ${assigneeName},
</p>
<p style="margin:0 0 8px;font-size:15px;line-height:1.6;color:#d1d5db;">
  This is a reminder — you have an upcoming follow-up <strong style="color:#ffffff;">tomorrow</strong>.
</p>
<table width="100%" cellpadding="0" cellspacing="0" style="background:#0f1621;border:1px solid #1f2937;border-radius:6px;margin:24px 0 28px;overflow:hidden;">
  <tr><td style="background:#ec028b;padding:2px 0;"></td></tr>
  <tr>
    <td style="padding:20px 24px;">
      <table width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td style="padding-bottom:14px;border-bottom:1px solid #1f2937;">
            <p style="margin:0 0 3px;font-size:10px;text-transform:uppercase;letter-spacing:2px;color:#6b7280;">Lead / Project</p>
            <p style="margin:0;font-size:16px;color:#ffffff;font-weight:800;">${leadName}</p>
          </td>
        </tr>
        <tr>
          <td style="padding-top:14px;padding-bottom:14px;border-bottom:1px solid #1f2937;">
            <p style="margin:0 0 3px;font-size:10px;text-transform:uppercase;letter-spacing:2px;color:#6b7280;">Follow-Up Type</p>
            <p style="margin:0;font-size:14px;color:#f3f4f6;font-weight:700;">${typeLabel}</p>
          </td>
        </tr>
        <tr>
          <td style="padding-top:14px;${fu.notes ? 'padding-bottom:14px;border-bottom:1px solid #1f2937;' : ''}">
            <p style="margin:0 0 3px;font-size:10px;text-transform:uppercase;letter-spacing:2px;color:#6b7280;">Scheduled For</p>
            <p style="margin:0;font-size:14px;color:#ec028b;font-weight:800;">Tomorrow${timeDisplay ? ` at ${timeDisplay}` : ''}</p>
          </td>
        </tr>
        ${fu.notes ? `
        <tr>
          <td style="padding-top:14px;">
            <p style="margin:0 0 3px;font-size:10px;text-transform:uppercase;letter-spacing:2px;color:#6b7280;">Notes</p>
            <p style="margin:0;font-size:14px;color:#d1d5db;line-height:1.6;">${fu.notes.replace(/\n/g, '<br/>')}</p>
          </td>
        </tr>` : ''}
      </table>
    </td>
  </tr>
</table>
<table cellpadding="0" cellspacing="0">
  <tr>
    <td style="background:#ec028b;border-radius:3px;">
      <a href="https://app.rhiveconstruction.com"
         style="display:inline-block;padding:12px 24px;color:#ffffff;font-size:13px;font-weight:800;text-decoration:none;letter-spacing:1px;text-transform:uppercase;">
        View in RHIVE →
      </a>
    </td>
  </tr>
</table>`;

                batch.push(
                    db.collection('mail').add({
                        to: resolveEmailRecipient(assigneeEmail),
                        from: 'RHIVE Support <support@rhiveconstruction.com>',
                        message: {
                            subject: `Reminder: Follow-up Tomorrow — ${leadName}`,
                            text: [
                                `Hi ${assigneeName},`,
                                '',
                                `Reminder: you have an upcoming follow-up tomorrow.`,
                                `Lead: ${leadName}`,
                                `Type: ${typeLabel}`,
                                fu.time ? `Time: ${timeDisplay}` : '',
                                fu.notes ? `Notes: ${fu.notes}` : '',
                                '',
                                '— RHIVE Construction',
                            ].filter(Boolean).join('\n'),
                            html: buildRhiveEmailHtml({
                                title: `Reminder: Follow-up Tomorrow — ${leadName}`,
                                subtitle: '24-Hour Advance Notice',
                                bodyHtml,
                            }),
                        },
                        createdAt: admin.firestore.FieldValue.serverTimestamp(),
                    })
                );

                console.log(`[sendDailyFollowUpReminders] Queued reminder for: ${leadName} → ${resolveEmailRecipient(assigneeEmail)}`);
            });

            await Promise.all(batch);
            console.log(`[sendDailyFollowUpReminders] Queued ${batch.length} reminder(s).`);
            return null;

        } catch (error) {
            console.error('[sendDailyFollowUpReminders] Error:', error.message);
            return null;
        }
    });

// ─────────────────────────────────────────────────────────────────────────────
// FIRESTORE TRIGGER: processMailQueue
// Watches the `mail` collection for new documents and sends them via Gmail SMTP.
// This replaces the Firebase "Trigger Email from Firestore" extension which
// had SMTP configuration issues.
//
// Required secret: RHIVE_SMTP_PASSWORD (set via firebase functions:secrets:set)
// ─────────────────────────────────────────────────────────────────────────────

exports.processMailQueue = functions
    .runWith({ secrets: ['RHIVE_SMTP_PASSWORD'] })
    .firestore.document('mail_outbox/{docId}')
    .onCreate(async (snap, context) => {
        const nodemailer = require('nodemailer');
        const db = admin.firestore();
        const docId = context.params.docId;
        const data = snap.data();

        // Skip if already processed (delivery field exists)
        if (data.delivery) {
            console.log(`[processMailQueue] Skipping ${docId} — already has delivery field.`);
            return null;
        }

        const SMTP_USER = 'sheena.l@rhiveconstruction.com';
        const SMTP_PASS = (process.env.RHIVE_SMTP_PASSWORD || '').replace(/\s+/g, '');

        if (!SMTP_PASS) {
            console.error('[processMailQueue] RHIVE_SMTP_PASSWORD secret not available.');
            await db.collection('mail_outbox').doc(docId).update({
                delivery: {
                    state: 'ERROR',
                    error: 'SMTP password secret not configured.',
                    attempts: 1,
                    endTime: admin.firestore.FieldValue.serverTimestamp(),
                }
            });
            return null;
        }

        const transporter = nodemailer.createTransport({
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            auth: {
                type: 'LOGIN',
                user: SMTP_USER,
                pass: SMTP_PASS,
            },
        });

        const msg = data.message || {};
        const mailOptions = {
            from: data.from || `RHIVE Office <Office@RhiveConstruction.com>`,
            to: Array.isArray(data.to) ? data.to.join(', ') : data.to,
            cc: data.cc,
            bcc: data.bcc,
            replyTo: data.replyTo || 'Office@RhiveConstruction.com',
            subject: msg.subject || '(No Subject)',
            text: msg.text,
            html: msg.html,
        };

        console.log(`[processMailQueue] Attempting send to: ${mailOptions.to} | Subject: ${mailOptions.subject}`);

        try {
            const info = await transporter.sendMail(mailOptions);
            console.log(`[processMailQueue] ✅ Sent to ${mailOptions.to} — MessageId: ${info.messageId}`);

            await db.collection('mail_outbox').doc(docId).set({
                delivery: {
                    state: 'SUCCESS',
                    endTime: admin.firestore.FieldValue.serverTimestamp(),
                    attempts: 1,
                    messageId: info.messageId,
                    info: { accepted: info.accepted, rejected: info.rejected },
                }
            }, { merge: true });
        } catch (error) {
            console.error(`[processMailQueue] ❌ Failed to send to ${mailOptions.to}:`, error.message);

            try {
                await db.collection('mail_outbox').doc(docId).update({
                    delivery: {
                        state: 'ERROR',
                        error: error.message,
                        endTime: admin.firestore.FieldValue.serverTimestamp(),
                        attempts: 1,
                    }
                });
            } catch (writeErr) {
                console.error('[processMailQueue] Failed to write error status:', writeErr.message);
            }
        }

        return null;
    });

/**
 * sendSignVerifyEmail - sends the customer their Sign & Verify portal link.
 * Body: { projectId, customerEmail, customerName, projectName, link }
 * Uses the Firestore 'mail' collection (Firebase Trigger Email extension) -
 * same mechanism as password-change notifications. Always queues if customerEmail provided.
 */
exports.sendSignVerifyEmail = functions
    .runWith({ secrets: ['RHIVE_SMTP_PASSWORD'] })
    .https.onRequest((req, res) => {
    return cors(req, res, async () => {
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
        const { projectId, customerEmail, customerName, projectName, link } = req.body || {};
        if (!projectId || !link) return res.status(400).json({ error: 'projectId and link are required' });
        const db = admin.firestore();
        try {
            // 1. Persist link + status to the project/lead document
            for (const colName of ['projects', 'leads']) {
                const ref = db.collection(colName).doc(projectId);
                const snap = await ref.get();
                if (snap.exists) {
                    await ref.update({
                        sign_verify_link: link,
                        sign_verify_sent_at: admin.firestore.FieldValue.serverTimestamp(),
                        sign_verify_status: 'link_sent',
                        updated_at: new Date().toISOString(),
                    });
                    break;
                }
            }

            // 2. Send email directly via Nodemailer (Gmail SMTP + App Password)
            if (customerEmail) {
                const name = customerName || 'Valued Customer';
                const proj = projectName || 'Your Roofing Project';

                const htmlParts = [
                    '<!DOCTYPE html><html><head>',
                    '<meta charset="utf-8" />',
                    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
                    '<title>Action Required: Complete Your Sign &amp; Verify - RHIVE Construction</title>',
                    '</head>',
                    '<body style="margin:0;padding:0;background:#050505;font-family:Rubik,Arial,sans-serif;color:#f3f4f6;">',
                    '<table width="100%" cellpadding="0" cellspacing="0" style="background:#050505;padding:40px 0;">',
                    '<tr><td align="center">',
                    '<table width="560" cellpadding="0" cellspacing="0" style="background:#0a0a0a;border:1px solid #374151;border-radius:4px;overflow:hidden;max-width:560px;">',
                    '<tr><td style="background:#ec028b;padding:4px 0;"></td></tr>',
                    '<tr><td style="padding:32px 36px 20px;">',
                    '<h1 style="margin:0 0 4px;font-size:22px;font-weight:800;color:#ffffff;">RHIVE <span style="color:#ec028b;">Construction</span></h1>',
                    '<p style="margin:0;font-size:11px;text-transform:uppercase;letter-spacing:2px;color:#6b7280;">Sign &amp; Verify Portal</p>',
                    '</td></tr>',
                    '<tr><td style="padding:0 36px 32px;">',
                    '<h2 style="margin:0 0 16px;font-size:18px;font-weight:700;color:#ffffff;">Action Required: Complete Your Verification</h2>',
                    '<p style="margin:0 0 8px;font-size:15px;line-height:1.6;color:#d1d5db;">Hello <strong style="color:#ffffff;">' + name + '</strong>,</p>',
                    '<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#9ca3af;">Your RHIVE Construction representative has initiated the Sign &amp; Verify process for your project: <strong style="color:#ffffff;">' + proj + '</strong>.</p>',
                    '<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#9ca3af;">Please complete the following steps through our secure portal:</p>',
                    '<table width="100%" cellpadding="0" cellspacing="0" style="background:#111827;border-left:3px solid #ec028b;border-radius:0 4px 4px 0;margin-bottom:28px;">',
                    '<tr><td style="padding:16px 20px;">',
                    '<p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#f3f4f6;">&#x2714; What you will need to provide:</p>',
                    '<ul style="margin:0;padding-left:20px;font-size:13px;line-height:1.8;color:#9ca3af;">',
                    '<li>Insurance policy claim number</li>',
                    '<li>Upload your insurance claim document</li>',
                    '<li>Select payment method: Deductible or ACV</li>',
                    '<li>Sign your authorization agreement</li>',
                    '</ul>',
                    '</td></tr>',
                    '</table>',
                    '<table cellpadding="0" cellspacing="0" style="margin-bottom:20px;">',
                    '<tr><td style="background:#ec028b;border-radius:3px;">',
                    '<a href="' + link + '" style="display:inline-block;padding:14px 32px;color:#ffffff;font-size:13px;font-weight:800;text-decoration:none;letter-spacing:1px;text-transform:uppercase;">Complete Verification &#x2192;</a>',
                    '</td></tr>',
                    '</table>',
                    '<p style="margin:0 0 28px;font-size:11px;color:#4b5563;word-break:break-all;">Or copy this link: <a href="' + link + '" style="color:#6b7280;text-decoration:none;">' + link + '</a></p>',
                    '<table width="100%" cellpadding="0" cellspacing="0" style="background:#111827;border:1px solid #1f2937;border-radius:4px;margin-bottom:8px;">',
                    '<tr><td style="padding:12px 16px;">',
                    '<p style="margin:0;font-size:12px;color:#9ca3af;">&#128222; Questions? Call us at <a href="tel:+18014410024" style="color:#ec028b;text-decoration:none;">(801) 441-0024</a></p>',
                    '</td></tr>',
                    '</table>',
                    '</td></tr>',
                    '<tr><td style="padding:20px 36px;border-top:1px solid #1f2937;">',
                    '<p style="margin:0;font-size:11px;color:#4b5563;">RHIVE Construction &middot; Brisbane, QLD &middot; Australia<br/><a href="mailto:support@rhiveconstruction.com" style="color:#6b7280;text-decoration:none;">support@rhiveconstruction.com</a></p>',
                    '</td></tr>',
                    '<tr><td style="background:#ec028b;padding:2px 0;"></td></tr>',
                    '</table>',
                    '</td></tr>',
                    '</table>',
                    '</body></html>'
                ];

                const plainText = [
                    'RHIVE Construction - Sign & Verify Portal',
                    '',
                    'Hello ' + name + ',',
                    '',
                    'Action Required: Complete Your Verification for "' + proj + '"',
                    '',
                    'Your RHIVE Construction representative has initiated the Sign & Verify process.',
                    '',
                    'Please complete the following steps through our secure portal:',
                    '  - Insurance policy claim number',
                    '  - Upload your insurance claim document',
                    '  - Select payment method: Deductible or ACV',
                    '  - Sign your authorization agreement',
                    '',
                    'Complete your verification here:',
                    link,
                    '',
                    'Questions? Call us at (801) 441-0024',
                    'Email: support@rhiveconstruction.com',
                    '',
                    '- RHIVE Construction - Brisbane, QLD - Australia'
                ].join('\n');

                // Send directly via Nodemailer (Gmail SMTP + App Password)
                const nodemailer = require('nodemailer');
                const smtpPass = process.env.RHIVE_SMTP_PASSWORD || process.env.SMTP_PASSWORD;
                if (!smtpPass) {
                    console.error('[sendSignVerifyEmail] RHIVE_SMTP_PASSWORD / SMTP_PASSWORD env var not set');
                    return res.status(500).json({ error: 'SMTP credentials not configured' });
                }

                const transporter = nodemailer.createTransport({
                    host: 'smtp.gmail.com',
                    port: 465,
                    secure: true,
                    auth: {
                        user: 'noreply@rhiveconstruction.com',
                        pass: smtpPass,

                    },
                });

                try {
                    await transporter.sendMail({
                        from: '"RHIVE Construction" <noreply@rhiveconstruction.com>',
                        to: customerEmail,
                        subject: `Action Required: Complete Your Sign & Verify - ${proj}`,
                        text: plainText,
                        html: htmlParts.join(''),
                    });
                    console.log(`[sendSignVerifyEmail] Email sent directly via SMTP to: ${customerEmail}`);
                    return res.status(200).json({ success: true, emailSent: true, link });
                } catch (smtpErr) {
                    console.warn(`[sendSignVerifyEmail] Direct SMTP delivery failed (${smtpErr.message}). Queuing to mail collection fallback.`);
                    await db.collection('mail').add({
                        to: customerEmail,
                        message: {
                            subject: `Action Required: Complete Your Sign & Verify - ${proj}`,
                            text: plainText,
                            html: htmlParts.join(''),
                        },
                        createdAt: admin.firestore.FieldValue.serverTimestamp(),
                    });
                    return res.status(200).json({ success: true, emailSent: false, queued: true, link, warning: smtpErr.message });
                }
            }

            return res.status(200).json({ success: true, emailSent: false, link, message: 'No customer email provided. Link saved to Firestore.' });
        } catch (error) {
            console.error('[sendSignVerifyEmail]', error);
            return res.status(500).json({ error: error.message });
        }
    });
});

/**
 * sendPasswordChangeNotification - sends security alert when a password is changed.
 * Body: { email, userName }
 */
exports.sendPasswordChangeNotification = functions
    .runWith({ secrets: ['RHIVE_SMTP_PASSWORD'] })
    .https.onRequest((req, res) => {
        return cors(req, res, async () => {
            if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
            const { email, userName } = req.body || {};
            if (!email) return res.status(400).json({ error: 'Email is required' });

            const smtpPass = process.env.RHIVE_SMTP_PASSWORD || process.env.SMTP_PASSWORD;
            if (!smtpPass) {
                console.error('[sendPasswordChangeNotification] SMTP password not configured.');
                return res.status(500).json({ error: 'SMTP credentials not configured' });
            }

            try {
                const nodemailer = require('nodemailer');
                const transporter = nodemailer.createTransport({
                    host: 'smtp.gmail.com',
                    port: 465,
                    secure: true,
                    auth: {
                        user: 'noreply@rhiveconstruction.com',
                        pass: smtpPass,
                    },
                });

                const greeting = userName || 'Valued User';
                try {
                    await transporter.sendMail({
                        from: '"RHIVE Security" <noreply@rhiveconstruction.com>',
                        to: email,
                        subject: 'Security Alert: Password Changed for your RHIVE Account',
                        text: `Hello ${greeting},\n\nYour RHIVE Construction account password was successfully updated.\n\nIf you did not perform this action, please contact support@rhiveconstruction.com immediately.\n\n- RHIVE Construction Security Team`,
                        html: `<div style="font-family:sans-serif;background:#050505;color:#f3f4f6;padding:24px;">
                            <h2 style="color:#ec028b;margin:0 0 12px;">RHIVE Security Alert</h2>
                            <p style="margin:0 0 12px;">Hello <strong>${greeting}</strong>,</p>
                            <p style="margin:0 0 16px;color:#d1d5db;">Your RHIVE Construction account password was successfully updated.</p>
                            <p style="margin:0 0 24px;color:#9ca3af;font-size:13px;">If you did not make this change, please reach out to <a href="mailto:support@rhiveconstruction.com" style="color:#ec028b;">support@rhiveconstruction.com</a> immediately.</p>
                            <p style="margin:0;font-size:11px;color:#6b7280;">RHIVE Construction &middot; Brisbane, QLD &middot; Australia</p>
                        </div>`,
                    });
                    return res.status(200).json({ success: true });
                } catch (smtpErr) {
                    console.warn(`[sendPasswordChangeNotification] SMTP failed (${smtpErr.message}). Writing to mail collection.`);
                    const db = admin.firestore();
                    await db.collection('mail').add({
                        to: email,
                        message: {
                            subject: 'Security Alert: Password Changed for your RHIVE Account',
                            text: `Hello ${greeting},\n\nYour RHIVE Construction account password was successfully updated.`,
                        },
                        createdAt: admin.firestore.FieldValue.serverTimestamp(),
                    });
                    return res.status(200).json({ success: true, queued: true, warning: smtpErr.message });
                }
            } catch (err) {
                console.error('[sendPasswordChangeNotification]', err);
                return res.status(500).json({ error: err.message });
            }
        });
    });

/**
 * sendEmailChangeNotification - sends security alert when an account email is changed.
 * Body: { oldEmail, newEmail, userName }
 */
exports.sendEmailChangeNotification = functions
    .runWith({ secrets: ['RHIVE_SMTP_PASSWORD'] })
    .https.onRequest((req, res) => {
        return cors(req, res, async () => {
            if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
            const { oldEmail, newEmail, userName } = req.body || {};
            const recipients = [oldEmail, newEmail].filter(Boolean);
            if (recipients.length === 0) return res.status(400).json({ error: 'At least one recipient email required' });

            const smtpPass = process.env.RHIVE_SMTP_PASSWORD || process.env.SMTP_PASSWORD;
            if (!smtpPass) {
                console.error('[sendEmailChangeNotification] SMTP password not configured.');
                return res.status(500).json({ error: 'SMTP credentials not configured' });
            }

            try {
                const nodemailer = require('nodemailer');
                const transporter = nodemailer.createTransport({
                    host: 'smtp.gmail.com',
                    port: 465,
                    secure: true,
                    auth: {
                        user: 'noreply@rhiveconstruction.com',
                        pass: smtpPass,
                    },
                });

                const greeting = userName || 'Valued User';
                await transporter.sendMail({
                    from: '"RHIVE Security" <noreply@rhiveconstruction.com>',
                    to: recipients.join(', '),
                    subject: 'Security Alert: Account Email Address Changed',
                    text: `Hello ${greeting},\n\nYour RHIVE Construction account email was updated (Old: ${oldEmail || 'None'}, New: ${newEmail || 'None'}).\n\nIf you did not make this change, please contact support@rhiveconstruction.com immediately.\n\n- RHIVE Construction Security Team`,
                    html: `<div style="font-family:sans-serif;background:#050505;color:#f3f4f6;padding:24px;">
                        <h2 style="color:#ec028b;margin:0 0 12px;">RHIVE Security Alert</h2>
                        <p style="margin:0 0 12px;">Hello <strong>${greeting}</strong>,</p>
                        <p style="margin:0 0 16px;color:#d1d5db;">Your RHIVE Construction account email address was updated.</p>
                        <ul style="color:#9ca3af;font-size:13px;line-height:1.6;">
                            <li><strong>Previous email:</strong> ${oldEmail || '—'}</li>
                            <li><strong>New email:</strong> ${newEmail || '—'}</li>
                        </ul>
                        <p style="margin:0 0 24px;color:#9ca3af;font-size:13px;">If you did not authorize this change, contact <a href="mailto:support@rhiveconstruction.com" style="color:#ec028b;">support@rhiveconstruction.com</a> immediately.</p>
                        <p style="margin:0;font-size:11px;color:#6b7280;">RHIVE Construction &middot; Brisbane, QLD &middot; Australia</p>
                    </div>`,
                });

                return res.status(200).json({ success: true });
            } catch (err) {
                console.error('[sendEmailChangeNotification]', err);
                return res.status(500).json({ error: err.message });
            }
        });
    });

/**
 * Standalone RHIVE CRM Message Dispatcher
 * Sends outbound SMS via JustCall v2.1 API using RHIVE's official line (435) 417-6637,
 * and saves the message directly to our 'inbox_messages' Firestore collection.
 */
exports.sendCrmMessage = functions.runWith({ secrets: ['JUSTCALL_API_KEY', 'JUSTCALL_API_SECRET', 'JUSTCALL_FROM_NUMBER'] }).https.onRequest((req, res) => {
    return cors(req, res, async () => {
        if (req.method === 'OPTIONS') {
            res.set('Access-Control-Allow-Origin', '*');
            res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
            res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
            return res.status(204).send('');
        }
        if (req.method !== 'POST') {
            return res.status(405).json({ error: 'Method Not Allowed' });
        }

        try {
            const { 
                channel = 'text', 
                recipientPhone, 
                recipientEmail, 
                recipientName, 
                messageBody, 
                subject, 
                senderName,
                clientId, 
                clientName, 
                campusName, 
                assignedTo,
                callDuration,
                callOutcome
            } = req.body;

            if (!messageBody && channel !== 'call') {
                return res.status(400).json({ error: 'Message body is required' });
            }

            const db = admin.firestore();
            const apiKey = process.env.JUSTCALL_API_KEY || '';
            const apiSecret = process.env.JUSTCALL_API_SECRET || '';
            const rawFromNumber = process.env.JUSTCALL_FROM_NUMBER || '+14354176637';

            let formattedFrom = rawFromNumber.trim();
            if (!formattedFrom.startsWith('+')) {
                if (formattedFrom.length === 11 && formattedFrom.startsWith('1')) formattedFrom = `+${formattedFrom}`;
                else if (formattedFrom.length === 10) formattedFrom = `+1${formattedFrom}`;
                else formattedFrom = '+14354176637';
            }

            let deliveryStatus = 'sent';
            let externalId = null;
            let deliveryError = null;

            if (channel === 'text') {
                if (!recipientPhone) {
                    return res.status(400).json({ error: 'Recipient phone number is required for SMS' });
                }

                // Format destination phone
                let cleanDigits = String(recipientPhone).trim().replace(/\D/g, '');
                let targetPhone = cleanDigits;
                if (cleanDigits.length === 10) targetPhone = `+1${cleanDigits}`;
                else if (cleanDigits.length === 11 && cleanDigits.startsWith('1')) targetPhone = `+${cleanDigits}`;
                else if (!cleanDigits.startsWith('+')) targetPhone = `+${cleanDigits}`;

                if (apiKey && apiSecret) {
                    try {
                        const payload = {
                            justcall_number: formattedFrom,
                            contact_number: targetPhone,
                            body: String(messageBody).trim()
                        };

                        const response = await axios.post('https://api.justcall.io/v2.1/texts/new', payload, {
                            headers: {
                                'Content-Type': 'application/json',
                                'Authorization': `${apiKey}:${apiSecret}`
                            },
                            timeout: 10000
                        });

                        if (response.status >= 200 && response.status < 300) {
                            externalId = response.data?.id || response.data?.data?.id || null;
                            deliveryStatus = 'delivered';
                            console.log(`[sendCrmMessage] JustCall SMS successfully delivered to ${targetPhone} from ${formattedFrom}`);
                        } else {
                            deliveryError = response.data?.message || JSON.stringify(response.data);
                            deliveryStatus = 'failed';
                        }
                    } catch (err) {
                        console.error('[sendCrmMessage] JustCall SMS error:', err.response?.data || err.message);
                        deliveryError = err.response?.data?.message || err.message;
                        deliveryStatus = 'failed';
                    }
                } else {
                    console.log(`[sendCrmMessage Simulation] From ${formattedFrom} To ${targetPhone}: ${messageBody}`);
                    deliveryStatus = 'simulated';
                }
            }

            // Queue email delivery via Google Workspace SMTP (mail_outbox)
            if (channel === 'email' && recipientEmail) {
                try {
                    await db.collection('mail_outbox').add({
                        to: recipientEmail,
                        from: `RHIVE Office <Office@RhiveConstruction.com>`,
                        replyTo: 'Office@RhiveConstruction.com',
                        message: {
                            subject: subject || 'Project Update from RHIVE Construction',
                            text: messageBody,
                            html: `<div style="font-family:sans-serif;background:#050505;color:#f3f4f6;padding:24px;border-radius:8px;">
                                <h2 style="color:#ec028b;margin:0 0 16px;">RHIVE Construction</h2>
                                <p style="margin:0 0 16px;line-height:1.6;font-size:14px;color:#d1d5db;">${messageBody.replace(/\n/g, '<br/>')}</p>
                                <hr style="border:none;border-top:1px solid #374151;margin:24px 0 16px;"/>
                                <p style="margin:0;font-size:12px;color:#9ca3af;">RHIVE Construction • (435) 417-6637 • Salt Lake City, Utah</p>
                            </div>`
                        },
                        createdAt: admin.firestore.FieldValue.serverTimestamp()
                    });
                    deliveryStatus = 'queued_smtp';
                    console.log(`[sendCrmMessage] Queued email to mail_outbox for ${recipientEmail}`);
                } catch (emailErr) {
                    console.error('[sendCrmMessage] Error queueing email to mail_outbox:', emailErr);
                }
            }

            // Save message to inbox_messages (no undefined values — Firestore rejects undefined)
            const msgDoc = {
                channel,
                direction: channel === 'call' ? 'inbound' : 'outbound',
                folder: channel === 'call' ? 'inbox' : 'sent',
                senderName: channel === 'call' ? (recipientName || 'Customer') : (senderName || 'RHIVE Office'),
                senderPhone: channel === 'call' ? (recipientPhone || '') : formattedFrom,
                senderEmail: channel === 'call' ? (recipientEmail || null) : 'Office@RhiveConstruction.com',
                recipientName: channel === 'call' ? (senderName || 'RHIVE Office') : (recipientName || 'Customer'),
                recipientPhone: channel === 'call' ? formattedFrom : (recipientPhone || null),
                recipientEmail: channel === 'call' ? 'Office@RhiveConstruction.com' : (recipientEmail || null),
                subject: subject || null,
                body: messageBody || `Logged call: ${callOutcome || 'Completed'} (${callDuration || '0s'})`,
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                created_at: new Date().toISOString(),
                unread: channel === 'call',
                client_id: clientId || null,
                client_name: clientName || null,
                campus_name: campusName || null,
                assigned_to: assignedTo || senderName || 'Kara',
                delivery_status: deliveryStatus,
                delivery_error: deliveryError || null,
                external_id: externalId ? String(externalId) : null,
                call_duration: callDuration || null,
                call_outcome: callOutcome || null
            };

            const docRef = await db.collection('inbox_messages').add(msgDoc);

            return res.status(200).json({
                success: deliveryStatus !== 'failed',
                id: docRef.id,
                message: { id: docRef.id, ...msgDoc },
                error: deliveryError
            });
        } catch (error) {
            console.error('[sendCrmMessage] Error:', error);
            return res.status(500).json({ error: error.message });
        }
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// INBOUND EMAIL SYNC (Gmail IMAP -> Firestore `inbox_messages`)
// Pulls recent incoming emails/replies from sheena.l@rhiveconstruction.com
// (including replies sent to Office@RhiveConstruction.com) into `inbox_messages`.
// Uses the same RHIVE_SMTP_PASSWORD Google App Password over IMAPS (port 993).
// ─────────────────────────────────────────────────────────────────────────────
async function syncGmailInboxToFirestore(limit = 20) {
    const crypto = require('crypto');
    const { ImapFlow } = require('imapflow');
    const { simpleParser } = require('mailparser');
    const db = admin.firestore();

    const IMAP_USER = 'sheena.l@rhiveconstruction.com';
    const IMAP_PASS = (process.env.RHIVE_SMTP_PASSWORD || '').replace(/\s+/g, '');

    if (!IMAP_PASS) {
        throw new Error('RHIVE_SMTP_PASSWORD secret not configured.');
    }

    const client = new ImapFlow({
        host: 'imap.gmail.com',
        port: 993,
        secure: true,
        auth: {
            user: IMAP_USER,
            pass: IMAP_PASS
        },
        logger: false
    });

    let importedCount = 0;
    let skippedCount = 0;
    const importedMessages = [];

    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
        const total = client.mailbox.exists || 0;
        if (total === 0) {
            return { totalChecked: 0, importedCount: 0, skippedCount: 0, importedMessages: [] };
        }

        const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);
        const startSeq = Math.max(1, total - safeLimit + 1);
        const range = `${startSeq}:*`;

        for await (const msg of client.fetch(range, { source: true, envelope: true, internalDate: true })) {
            try {
                const parsed = await simpleParser(msg.source);
                const messageId = (parsed.messageId || msg.envelope?.messageId || `uid-${msg.uid}-${msg.internalDate || Date.now()}`).trim();
                const docId = `inbound_${crypto.createHash('sha1').update(messageId).digest('hex').slice(0, 20)}`;

                const docRef = db.collection('inbox_messages').doc(docId);
                const existing = await docRef.get();
                if (existing.exists) {
                    skippedCount++;
                    continue;
                }

                const fromObj = parsed.from?.value?.[0] || {};
                const senderEmail = (fromObj.address || '').toLowerCase().trim();
                const senderName = (fromObj.name || (senderEmail ? senderEmail.split('@')[0] : 'Unknown Sender')).trim();

                // Skip automated bounce / mailer-daemon noise
                if (senderEmail.includes('mailer-daemon') || senderEmail.includes('postmaster@')) {
                    skippedCount++;
                    continue;
                }

                const toObj = parsed.to?.value?.[0] || {};
                const recipientEmail = (toObj.address || 'Office@RhiveConstruction.com').trim();
                const msgDate = parsed.date ? new Date(parsed.date) : new Date();
                const isToday = msgDate.toDateString() === new Date().toDateString();
                const displayTime = isToday
                    ? msgDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/Denver' })
                    : msgDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Denver' });

                const rawText = (parsed.text || '').trim();
                const cleanBody = (rawText || (parsed.html ? parsed.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '(Empty Email Body)')).slice(0, 4000);

                const docPayload = {
                    channel: 'email',
                    direction: 'inbound',
                    folder: 'inbox',
                    senderName,
                    senderEmail: senderEmail || null,
                    senderPhone: null,
                    recipientName: 'RHIVE Office',
                    recipientEmail,
                    subject: parsed.subject || '(No Subject)',
                    body: cleanBody,
                    timestamp: displayTime,
                    created_at: msgDate.toISOString(),
                    unread: true,
                    client_id: null,
                    client_name: senderName,
                    campus_name: null,
                    assigned_to: 'Kara',
                    delivery_status: 'received',
                    external_id: messageId,
                    source: 'gmail_imap'
                };

                await docRef.set(docPayload);
                importedCount++;
                importedMessages.push({ id: docId, ...docPayload });
            } catch (parseErr) {
                console.warn('[syncGmailInboxToFirestore] Failed to parse message:', parseErr.message);
            }
        }

        return { totalChecked: total - startSeq + 1, importedCount, skippedCount, importedMessages };
    } finally {
        lock.release();
        await client.logout().catch(() => {});
    }
}

exports.syncInboundEmails = functions
    .runWith({ secrets: ['RHIVE_SMTP_PASSWORD'], timeoutSeconds: 60, memory: '512MB' })
    .https.onRequest((req, res) => {
        cors(req, res, async () => {
            try {
                const limit = req.body?.limit || req.query?.limit || 20;
                const result = await syncGmailInboxToFirestore(limit);
                console.log(`[syncInboundEmails] Checked ${result.totalChecked}, imported ${result.importedCount}, skipped ${result.skippedCount}`);
                return res.status(200).json({ success: true, ...result });
            } catch (error) {
                console.error('[syncInboundEmails] Error:', error);
                return res.status(500).json({ success: false, error: error.message });
            }
        });
    });

exports.scheduledInboundEmailSync = functions
    .runWith({ secrets: ['RHIVE_SMTP_PASSWORD'], timeoutSeconds: 60, memory: '512MB' })
    .pubsub.schedule('every 2 minutes')
    .onRun(async () => {
        try {
            const result = await syncGmailInboxToFirestore(15);
            console.log(`[scheduledInboundEmailSync] Checked ${result.totalChecked}, imported ${result.importedCount}, skipped ${result.skippedCount}`);
        } catch (error) {
            console.error('[scheduledInboundEmailSync] Error:', error.message);
        }
        return null;
    });

// ─────────────────────────────────────────────────────────────────────────────
// LOGIN EVENT TELEMETRY (from Michael-omnibuild)
// ─────────────────────────────────────────────────────────────────────────────
exports.logLoginEvent = functions.https.onRequest((req, res) => {
    return cors(req, res, async () => {
        if (req.method !== 'POST') {
            return res.status(405).json({ error: 'Method not allowed' });
        }

        try {
            const db = admin.firestore();
            const forwardedFor = req.headers['x-forwarded-for'] || '';
            const clientIp = forwardedFor.split(',')[0].trim() || req.ip || 'unknown';

            let geoData = {
                ip: clientIp,
                city: 'unknown',
                region: 'unknown',
                country: 'unknown',
                countryName: 'unknown',
                latitude: null,
                longitude: null,
                timezone: 'unknown',
            };

            if (clientIp && clientIp !== 'unknown' && clientIp !== '::1' && clientIp !== '127.0.0.1') {
                try {
                    const geoRes = await axios.get(`https://ipapi.co/${clientIp}/json/`, {
                        timeout: 4000,
                        headers: { 'User-Agent': 'RHIVE-QOS/1.0' },
                    });
                    const g = geoRes.data;
                    if (g && !g.error) {
                        geoData = {
                            ip:          g.ip          || clientIp,
                            city:        g.city        || 'unknown',
                            region:      g.region      || 'unknown',
                            country:     g.country     || 'unknown',
                            countryName: g.country_name || 'unknown',
                            latitude:    typeof g.latitude  === 'number' ? g.latitude  : null,
                            longitude:   typeof g.longitude === 'number' ? g.longitude : null,
                            timezone:    g.timezone    || 'unknown',
                        };
                    }
                } catch (geoErr) {
                    console.warn('[logLoginEvent] geo-lookup failed:', geoErr.message);
                }
            }

            const {
                actionType   = 'LOGIN',
                description  = 'User logged in',
                userId       = 'anonymous',
                userName     = 'Anonymous',
                userRole     = 'Guest',
                email        = '',
                payload      = {},
            } = req.body || {};

            const logDoc = {
                userId,
                userName,
                userRole,
                actionType,
                description,
                payload: {
                    recordId:   payload.recordId   || '',
                    recordName: payload.recordName || payload.name || '',
                    collection: payload.collection || '',
                    stage:      payload.stage      || '',
                    reason:     payload.reason     || '',
                    changes:    payload.changes    || [],
                    ...(email ? { email } : {}),
                    ...payload,
                },
                ipAddress:   geoData.ip,
                city:        geoData.city,
                region:      geoData.region,
                country:     geoData.country,
                countryName: geoData.countryName,
                latitude:    geoData.latitude,
                longitude:   geoData.longitude,
                timezone:    geoData.timezone,
                timestamp:   new Date().toISOString(),
                read:        false,
            };

            const docRef = await db.collection('user_log').add(logDoc);
            return res.status(200).json({ success: true, id: docRef.id, ip: geoData.ip });
        } catch (error) {
            console.error('[logLoginEvent] Error:', error);
            return res.status(500).json({ success: false, error: error.message });
        }
    });
});
