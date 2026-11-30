
import React, { useEffect, useRef } from 'react';
import { logUserActivity, LOG_ACTIONS, PAGE_NAMES } from './lib/userActivityLogger';
import { PricingProvider } from './contexts/PricingContext';
import { MockDatabaseProvider, useMockDB } from './contexts/MockDatabaseContext';
import { NavigationProvider, useNavigation } from './contexts/NavigationContext';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { NotificationProvider } from './contexts/NotificationContext';
import { Sidebar } from './components/Sidebar';
import LoginPage from './pages/LoginPage';
import PasswordResetPage from './pages/PasswordResetPage';
import { GlobalHeader } from './components/GlobalHeader';
import RhiveHeader from './components/website/RhiveHeader';
import { pageComponentMap } from './pageRegistry';
import { CircuitryBackground } from './components/CircuitryBackground';
import { FloatingEstimator } from './components/FloatingEstimator';
import { CookieConsentBanner } from './components/website/CookieConsentBanner';
import { GlobalChatWidget } from './components/chat/GlobalChatWidget';
import HunniChatWidget from './components/website/HunniChatWidget';
import PublicWebHeader from './components/website/PublicWebHeader';
import { DevNavigator } from './components/DevNavigator';
import { FloatingBackButton } from './components/FloatingBackButton';
import { GlobalCustomerLookupModal } from './components/GlobalCustomerLookupModal';
import { GlobalWeatherModal } from './components/GlobalWeatherModal';
import { navigateToIntake } from './lib/intakeRouting';
import { cn } from './lib/utils';
import { session } from './lib/session';

// Check if the current URL is a password reset link (Firebase Auth or Firestore-based)
const isPasswordResetFlow = (): boolean => {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    return (mode === 'resetPassword' && !!params.get('oobCode')) ||
           (mode === 'firestoreReset' && !!params.get('token'));
};

// ── Clean URL Path Registry ────────────────────────────────────────────────────
// Maps a URL pathname to a pageComponentMap key.
// Pages listed here are rendered as standalone website pages (no CRM chrome, no login required).
// To add a new public URL: add an entry below and deploy — no other changes needed.
const PATH_ROUTES: Record<string, string> = {
    '/estimate-tool': 'estimate-tool',
    '/map':           'INTERNAL-BPM',
    '/services/residential-roof-replacement': 'P-SEO-RESIDENTIAL',
    '/commercial-roofing':                   'P-SEO-COMMERCIAL',
    '/services/commercial-flat-roofing':     'P-SEO-COMMERCIAL',
    '/services/roofing-accessories':         'P-SEO-ACCESSORIES',
    '/zero-surprises-pricing':                'P-SEO-PRICING',
    '/service-areas/sandy-ut':               'P-SEO-SANDY',
    '/service-areas/west-jordan-ut':         'P-SEO-WESTJORDAN',
    '/service-areas/salt-lake-city-ut':      'P-SEO-SLC',
    '/service-areas/bountiful-ut':           'P-SEO-BOUNTIFUL',
    '/service-areas/clearfield-ut':          'P-SEO-CLEARFIELD',
    '/service-areas/cottonwood-heights-ut':  'P-SEO-COTTONWOOD',
    '/service-areas/draper-ut':              'P-SEO-DRAPER',
    '/service-areas/herriman-ut':            'P-SEO-HERRIMAN',
    '/service-areas/holladay-ut':            'P-SEO-HOLLADAY',
    '/service-areas/kearns-ut':              'P-SEO-KEARNS',
    '/service-areas/layton-ut':              'P-SEO-LAYTON',
    '/service-areas/magna-ut':               'P-SEO-MAGNA',
    '/service-areas/midvale-ut':             'P-SEO-MIDVALE',
    '/service-areas/millcreek-ut':           'P-SEO-MILLCREEK',
    '/service-areas/murray-ut':              'P-SEO-MURRAY',
    '/service-areas/north-salt-lake-ut':     'P-SEO-NSL',
    '/service-areas/ogden-ut':               'P-SEO-OGDEN',
    '/service-areas/park-city-ut':           'P-SEO-PARKCITY',
    '/service-areas/south-jordan-ut':        'P-SEO-SOUTHJORDAN',
    '/service-areas/sugar-house-ut':         'P-SEO-SUGARHOUSE',
    '/service-areas/taylorsville-ut':        'P-SEO-TAYLORSVILLE',
    '/service-areas/tooele-ut':              'P-SEO-TOOELE',
    '/service-areas/west-valley-city-ut':    'P-SEO-WESTVALLEY',
    '/faq':                                  'P-SEO-FAQ',
    '/blog':                                 'P-SEO-BLOG-INDEX',
    '/blog/roof-replacement-cost-utah':      'P-SEO-BLOG-1',
    '/blog/ice-dams-prevention-utah':        'P-SEO-BLOG-2',
    '/blog/roof-damage-insurance-claims-utah': 'P-SEO-BLOG-3',
    '/blog/owens-corning-vs-gaf-shingles-utah': 'P-SEO-BLOG-4',
    '/blog/tpo-vs-pvc-commercial-flat-roofing': 'P-SEO-BLOG-5',
    '/blog/diy-roof-checklist-utah':          'P-SEO-BLOG-6',
    '/blog/female-leadership-construction':   'P-SEO-BLOG-7',
    '/blog/seamless-gutters-importance-utah': 'P-SEO-BLOG-8',
    '/blog/solar-panels-roof-replacement-utah': 'P-SEO-BLOG-9',
    '/blog/how-to-choose-reputable-roofing-contractor-utah': 'P-SEO-BLOG-10',
    '/blog/roof-repair-vs-full-replacement-utah-guide': 'P-SEO-BLOG-11',
    '/blog/unfinished-roof-contractor-ghosted-utah-recourse': 'P-SEO-BLOG-12',
    '/blog/how-long-does-roof-replacement-take-utah': 'P-SEO-BLOG-13',
    '/blog/how-do-i-know-if-insurance-covers-roof-repair-utah': 'P-SEO-BLOG-14',
    '/blog/how-do-i-know-if-insurance-covers-full-roof-replacement-utah': 'P-SEO-BLOG-15',
    '/blog/roof-replacement-financing-financial-assistance-utah': 'P-SEO-BLOG-16',
    '/blog/fastest-emergency-roof-repair-salt-lake-city-utah': 'P-SEO-BLOG-17',
    '/blog/what-to-check-on-roof-after-hail-storm-utah': 'P-SEO-BLOG-18',
    '/blog/navigating-roofing-insurance-claims-salt-lake-city-utah': 'P-SEO-BLOG-19',
    '/blog/asphalt-shingle-granule-loss-causes-remedies': 'P-SEO-BLOG-20',
    '/blog/commercial-tpo-vs-pvc-roofing-utah-guide': 'P-SEO-BLOG-21',
    '/blog/roofing-insurance-claims-utah-wind-hail-guide': 'P-SEO-BLOG-22',
    '/blog/rhive-abundance-feature-local-utah-businesses': 'P-SEO-BLOG-23',
    '/blog/rhive-abundance-network-community-referrals':   'P-SEO-BLOG-24',
    '/blog/roof-insurance-claims-utah-step-by-step-guide': 'P-SEO-BLOG-25',
    '/blog/roof-replacement-financing-utah-options': 'P-SEO-BLOG-26',
    '/blog/ice-dam-prevention-mitigation-utah-guide': 'P-SEO-BLOG-27',
    '/blog/hail-damage-insurance-claims-utah-inspection-guide': 'P-SEO-BLOG-28',
    '/blog/top-rated-roofing-contractor-bountiful-ut': 'P-SEO-BLOG-29',
    '/blog/rhive-fall-roof-maintenance-guide-utah': 'P-SEO-BLOG-30',
    '/blog/utah-services-by-rhive': 'P-SEO-BLOG-31',
    '/blog/owens-corning-duration-vs-duration-flex-utah': 'P-SEO-BLOG-32',
    '/blog/commercial-tpo-vs-pvc-flat-roofing-utah': 'P-SEO-BLOG-33',
    '/blog/seamless-aluminum-gutters-leaf-protection-utah': 'P-SEO-BLOG-34',
    '/blog/solar-panel-detach-reset-roof-replacement-utah': 'P-SEO-BLOG-35',
    '/blog/roofing-contractor-south-jordan-ut': 'P-SEO-BLOG-36',
    '/privacy':                               'P-PRIVACY',
    '/terms':                                 'P-TERMS',
};

// Resolved on module load — null means this is a normal app route
const CLEAN_PATH_PAGE: string | null = PATH_ROUTES[window.location.pathname] ?? null;

// Detect CUSTOMER-SIGN-VERIFY page (link-only, no auth, no sidebar)
const IS_SIGN_VERIFY_ROUTE = ((): boolean => {
    if (window.location.pathname === '/sign-verify') return true;
    const params = new URLSearchParams(window.location.search);
    return params.get('page') === 'CUSTOMER-SIGN-VERIFY';
})();

// ── Customer Sign & Verify Full-Screen Renderer ——————————————————————————————————
const SignVerifyRenderer: React.FC = () => {
    const SignVerifyPage = pageComponentMap['CUSTOMER-SIGN-VERIFY'];
    return (
        <div className="fixed inset-0 w-screen h-screen overflow-hidden font-sans">
            {SignVerifyPage && <SignVerifyPage />}
        </div>
    );
};

// ── Canonical URL Synchronizer ───────────────────────────────────────────────
const updateCanonicalUrl = (pathname: string = window.location.pathname) => {
    try {
        let cleanPath = pathname === '/' ? '/' : pathname.replace(/\/$/, '');
        if (cleanPath === '/commercial-roofing') {
            cleanPath = '/services/commercial-flat-roofing';
        }
        const canonicalUrl = `https://www.rhiveconstruction.com${cleanPath}`;
        let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
        if (!link) {
            link = document.createElement('link');
            link.setAttribute('rel', 'canonical');
            document.head.appendChild(link);
        }
        link.setAttribute('href', canonicalUrl);

        let ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
        if (!ogUrl) {
            ogUrl = document.createElement('meta');
            ogUrl.setAttribute('property', 'og:url');
            document.head.appendChild(ogUrl);
        }
        ogUrl.setAttribute('content', canonicalUrl);
    } catch (e) {
        // Safe fallback in SSR or restricted environments
    }
};

// ── Clean Path Full-Screen Renderer ───────────────────────────────────────────
// Rendered when the URL pathname matches a PATH_ROUTES entry.
// COMPLETELY ISOLATED from the CRM provider tree:
//   - No NavigationContext, no MockDatabaseContext, no NotificationContext
//   - PricingProvider only (estimate tool needs pricing data)
//   - PublicWebHeader: context-free website nav (window.location.href links)
// A customer arriving via QR code will never touch or see any CRM state.
const CleanPathRenderer: React.FC<{ pageId: string }> = ({ pageId }) => {
    const { theme } = useTheme();
    const isDark = theme === 'dark';
    const PageComponent = pageComponentMap[pageId];

    useEffect(() => {
        updateCanonicalUrl(window.location.pathname);
    }, [pageId]);

    return (
        <PricingProvider>
            <div className={cn(
                'fixed inset-0 w-screen h-screen overflow-hidden font-sans transition-colors duration-500',
                isDark ? 'bg-black text-white' : 'bg-[#F8F9FA] text-black'
            )}>
                <CircuitryBackground
                    backgroundColor={isDark ? '#000000' : '#F8F9FA'}
                    dotColor="#ec028b"
                    lineColor="236, 2, 139"
                />
                {/* Website nav header — context-free, no CRM hooks */}
                <PublicWebHeader />
                <main className="relative z-10 w-full h-full overflow-y-auto pt-12">
                    {PageComponent ? <PageComponent /> : (
                        <div className="flex items-center justify-center h-full">
                            <p className="text-gray-400 font-mono">Page not found.</p>
                        </div>
                    )}
                </main>
                <CookieConsentBanner />
                {/* FloatingBackButton and DevNavigator intentionally excluded —
                    both use useNavigation() which is not available in the public zone. */}
            </div>
        </PricingProvider>
    );
};

const AppContentAuthenticated: React.FC = () => {
    const { activePageId, setActivePageId, showEditorMenu } = useNavigation();
    const { currentUser } = useMockDB();
    const { theme } = useTheme();
    const isDark = theme === 'dark';
    const mainRef = React.useRef<HTMLElement>(null);

    const pageVisitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Refresh the 24-hour session window on any user activity
    useEffect(() => {
        const refresh = () => session.refresh();
        window.addEventListener('click',   refresh, { passive: true });
        window.addEventListener('keydown', refresh, { passive: true });
        window.addEventListener('scroll',  refresh, { passive: true });
        return () => {
            window.removeEventListener('click',   refresh);
            window.removeEventListener('keydown', refresh);
            window.removeEventListener('scroll',  refresh);
        };
    }, []);

    // Log page navigation with 2-second debounce to reduce noise from rapid switching
    useEffect(() => {
        if (!activePageId || !currentUser) return;
        // Skip logging the Log viewer itself to prevent infinite feedback loops
        if (activePageId === 'A-LOGS') return;
        if (pageVisitTimer.current) clearTimeout(pageVisitTimer.current);
        pageVisitTimer.current = setTimeout(() => {
            const pageName = PAGE_NAMES[activePageId] || activePageId;
            logUserActivity(
                LOG_ACTIONS.PAGE_VISITED,
                `Visited: ${pageName}`,
                { pageId: activePageId, pageName }
            );
        }, 2000);
        return () => {
            if (pageVisitTimer.current) clearTimeout(pageVisitTimer.current);
        };
    }, [activePageId, currentUser]);

    useEffect(() => {
        if (mainRef.current) {
            mainRef.current.scrollTop = 0;
        }
        if (activePageId === 'P-00' || activePageId === 'P-00-V2' || activePageId === 'P-00-V3') {
            sessionStorage.setItem('lastHomepageId', activePageId);
        }
    }, [activePageId]);

    useEffect(() => {
        // If logged in and active page is P-06 (login page), redirect to role-based dashboard
        if (currentUser && activePageId === 'P-06') {
            let target = 'E-01';
            switch (currentUser.role) {
                case 'Customer': target = 'C-01'; break;
                case 'Contractor': target = 'CO-01'; break;
                case 'Supplier': target = 'S-01'; break;
            }
            setActivePageId(target);
        }
    }, [activePageId, currentUser, setActivePageId]);

    useEffect(() => {
        const handleCustomNav = (e: any) => {
            if (e.detail) setActivePageId(e.detail);
        };
        const handleRoofConfigurator = (e: any) => {
            if (e.detail?.mode === 'estimate') {
                sessionStorage.removeItem('estimateAddress');
                if (e.detail?.address) {
                    sessionStorage.setItem('estimateAddress', e.detail.address);
                }
                setActivePageId('P-12');
            } else {
                sessionStorage.removeItem('intakeScopeType');
                sessionStorage.removeItem('intakePurchaseIntent');
                sessionStorage.removeItem('globalSearchQuery');
                if (e.detail?.address) {
                    sessionStorage.setItem('globalSearchQuery', e.detail.address);
                }
                setActivePageId('E-02a');
            }
        };
        window.addEventListener('nav-page', handleCustomNav);
        window.addEventListener('open-roof-configurator', handleRoofConfigurator);
        const handleOpenIntake = () => setActivePageId('E-02a');
        window.addEventListener('open-intake', handleOpenIntake);
        return () => {
            window.removeEventListener('nav-page', handleCustomNav);
            window.removeEventListener('open-roof-configurator', handleRoofConfigurator);
            window.removeEventListener('open-intake', handleOpenIntake);
        };
    }, [setActivePageId]);

    useEffect(() => {
        // Only redirect to role dashboard from the login page (P-06) or when no page is set.
        // Do NOT redirect from other public pages like Estimate Tool (P-12).
        if (currentUser && (!activePageId || activePageId === 'P-06')) {
            switch (currentUser.role) {
                case 'Super Admin': setActivePageId('SA-01'); break;
                case 'Admin': setActivePageId('E-01'); break;
                case 'Employee': setActivePageId('E-01'); break;
                case 'Customer': setActivePageId('C-01'); break;
                case 'Contractor': setActivePageId('CO-01'); break;
                case 'Supplier': setActivePageId('S-01'); break;
                default: setActivePageId('P-00'); break;
            }
        }
    }, [currentUser, setActivePageId, activePageId]);

    const CurrentPage = React.useMemo(
        () => pageComponentMap[activePageId] || (() => <div className="p-10 text-gray-400">Select a page from the menu.</div>),
        [activePageId]
    );

    const isPublicRoute = activePageId?.startsWith('P-') ?? false;

    return (
        <div className={cn(
            "fixed inset-0 w-screen h-screen overflow-hidden font-sans transition-colors duration-500",
            isDark ? "bg-black text-white" : "bg-[#F8F9FA] text-black"
        )}>
            <CircuitryBackground
                backgroundColor={isDark ? "#000000" : "#F8F9FA"}
                dotColor={isDark ? "#ec028b" : "#ec028b"}
                lineColor={isDark ? "236, 2, 139" : "236, 2, 139"}
            />
            <GlobalHeader />

            <div className="relative z-10 flex h-full w-full pt-12">
                <Sidebar />
                <main 
                    ref={mainRef}
                    className={cn(
                    "flex-1 h-full overflow-y-auto relative transition-colors duration-500 border-l",
                    isDark ? "bg-black/20 border-white/5" : "bg-white/20 border-black/5"
                )}>
                    <CurrentPage />
                </main>
            </div>
            {isPublicRoute && <FloatingEstimator />}
            {isPublicRoute && <CookieConsentBanner />}
            <GlobalChatWidget />
            <FloatingBackButton />
            {isPublicRoute && <HunniChatWidget />}
            <GlobalCustomerLookupModal />
            <GlobalWeatherModal />
            {window.location.hostname === 'localhost' && <DevNavigator />}
        </div>
    );
};

const LoginBridge: React.FC = () => {
    const { currentUser, login } = useMockDB();
    const { activePageId, setActivePageId } = useNavigation();
    const { theme } = useTheme();
    const isDark = theme === 'dark';
    const mainRef = React.useRef<HTMLElement>(null);

    // Derive the public page target — computed unconditionally so useMemo is always at top level
    const isPagePublic = !!(activePageId && (activePageId.startsWith('P-') || activePageId === 'E-02a'));
    const targetPageId = isPagePublic ? activePageId : 'P-00';

    // Stable component reference — only recreated when the target page actually changes
    // MUST be at the top level (not inside an if-block) to satisfy Rules of Hooks
    const PublicCurrentPage = React.useMemo(
        () => pageComponentMap[targetPageId] || pageComponentMap['P-00'],
        [targetPageId]
    );

    // Set up unauthenticated custom event navigation listeners
    useEffect(() => {
        const handleCustomNav = (e: any) => {
            if (e.detail) setActivePageId(e.detail);
        };
        const handleRoofConfigurator = (e: any) => {
            const isQuote = e.detail?.mode === 'quote';
            navigateToIntake({
                intent: isQuote ? 'Certified Quote' : 'Instant Estimate',
                address: e.detail?.address
            });
        };
        const handleOpenEstimatorEvent = (e: any) => {
            const concern = e.detail?.concern || e.detail?.protocol;
            if (!concern) return;

            if (concern === 'Emergency Leak') {
                navigateToIntake({ scope: 'Repair', activeLeak: true });
            } else if (concern === 'Certified Quote' || concern === 'CERTIFIED QUOTE') {
                navigateToIntake({ intent: 'Certified Quote', address: e.detail?.address });
            } else if (concern === 'Instant Estimate' || concern === 'INSTANT ESTIMATE') {
                navigateToIntake({ intent: 'Instant Estimate', address: e.detail?.address });
            } else if (concern === 'Commercial / Industrial') {
                navigateToIntake({ category: 'Commercial', intent: 'Certified Quote' });
            } else if (concern === 'Portfolio Management') {
                navigateToIntake({ category: 'Commercial', intent: 'Inspection' });
            } else if (concern === 'Inspection' || concern === 'Schedule Inspection') {
                navigateToIntake({ intent: 'Inspection' });
            }
        };
        window.addEventListener('nav-page', handleCustomNav);
        window.addEventListener('open-roof-configurator', handleRoofConfigurator);
        const handleOpenIntake = () => setActivePageId('E-02a');
        window.addEventListener('open-intake', handleOpenIntake);
        window.addEventListener('open-estimator', handleOpenEstimatorEvent);

        return () => {
            window.removeEventListener('nav-page', handleCustomNav);
            window.removeEventListener('open-roof-configurator', handleRoofConfigurator);
            window.removeEventListener('open-intake', handleOpenIntake);
            window.removeEventListener('open-estimator', handleOpenEstimatorEvent);
        };
    }, [setActivePageId]);

    // Force non-public pages back to home if logged out
    useEffect(() => {
        if (!currentUser) {
            if (activePageId && !activePageId.startsWith('P-') && activePageId !== 'E-02a') {
                setActivePageId('P-00-V3');
            }
        }
    }, [currentUser, activePageId, setActivePageId]);

    // ── Password reset link interceptor ──────────────────────────────────────
    // Firebase email links arrive as /?mode=resetPassword&oobCode=xxx
    // Render the reset page immediately, regardless of auth state.
    if (isPasswordResetFlow()) {
        return (
            <div className={cn(
                "fixed inset-0 w-screen h-screen overflow-auto transition-colors duration-500",
                isDark ? "bg-black text-white" : "bg-[#F8F9FA] text-black"
            )}>
                <CircuitryBackground
                    backgroundColor={isDark ? "#000000" : "#F8F9FA"}
                    dotColor={isDark ? "#ec028b" : "#ec028b"}
                    lineColor={isDark ? "236, 2, 139" : "236, 2, 139"}
                />
                <GlobalHeader />
                <main className="relative z-10 w-full min-h-full pt-12 flex items-center justify-center px-4 py-8">
                    <PasswordResetPage />
                </main>
            </div>
        );
    }

    // Scroll to top and update canonical URL when activePageId changes for public layout
    useEffect(() => {
        if (!currentUser) {
            updateCanonicalUrl();
            if (mainRef.current) {
                mainRef.current.scrollTop = 0;
            }
            if (activePageId === 'P-00' || activePageId === 'P-00-V2' || activePageId === 'P-00-V3') {
                sessionStorage.setItem('lastHomepageId', activePageId);
            }
        }
    }, [activePageId, currentUser]);

    if (!currentUser) {
        const isLoginPage = activePageId === 'P-06';

        if (isPagePublic && !isLoginPage && PublicCurrentPage) {
            const showHeader = activePageId !== 'P-12';
            return (
                <div className={cn(
                    "fixed inset-0 w-screen h-screen overflow-hidden font-sans transition-colors duration-500",
                    isDark ? "bg-black text-white" : "bg-[#F8F9FA] text-black"
                )}>
                    <CircuitryBackground
                        backgroundColor={isDark ? "#000000" : "#F8F9FA"}
                        dotColor={isDark ? "#ec028b" : "#ec028b"}
                        lineColor={isDark ? "236, 2, 139" : "236, 2, 139"}
                    />
                    {showHeader && <RhiveHeader />}
                    <main 
                        ref={mainRef} 
                        className={cn(
                            "relative z-10 w-full h-full overflow-y-auto relative",
                            showHeader && "pt-12"
                        )}
                    >
                        <PublicCurrentPage />
                    </main>
                    <FloatingEstimator />
                    <CookieConsentBanner />
                    <FloatingBackButton />
                    {window.location.hostname === 'localhost' && <DevNavigator />}
                </div>
            );
        }

        return (
            <div className={cn(
                "fixed inset-0 w-screen h-screen overflow-hidden transition-colors duration-500",
                isDark ? "bg-black text-white" : "bg-[#F8F9FA] text-black"
            )}>
                <CircuitryBackground
                    backgroundColor={isDark ? "#000000" : "#F8F9FA"}
                    dotColor={isDark ? "#ec028b" : "#ec028b"}
                    lineColor={isDark ? "236, 2, 139" : "236, 2, 139"}
                />
                <GlobalHeader />
                <main className="relative z-10 w-full h-full pt-12 flex items-center justify-center overflow-auto px-4">
                    <LoginPage onLogin={login} />
                </main>
                <FloatingEstimator />
                <CookieConsentBanner />
                <HunniChatWidget />
                <GlobalCustomerLookupModal />
                <GlobalWeatherModal />
                {window.location.hostname === 'localhost' && <DevNavigator />}
            </div>
        );
    }

    // ── Authenticated users on Estimate Tool ──────────────────────────────────
    // Render the estimate tool in the public layout when logged in to prevent the
    // double CircuitryBackground conflict that causes a black screen.
    if (currentUser && (activePageId === 'P-12' || activePageId === 'estimate-tool')) {
        const EstimatePageComponent = pageComponentMap['estimate-tool'] ?? pageComponentMap['P-12'];
        return (
            <div className={cn(
                "fixed inset-0 w-screen h-screen overflow-hidden font-sans transition-colors duration-500",
                isDark ? "bg-black text-white" : "bg-[#F8F9FA] text-black"
            )}>
                <CircuitryBackground
                    backgroundColor={isDark ? "#000000" : "#F8F9FA"}
                    dotColor={isDark ? "#ec028b" : "#ec028b"}
                    lineColor={isDark ? "236, 2, 139" : "236, 2, 139"}
                />
                <main ref={mainRef} className="relative z-10 w-full h-full overflow-y-auto">
                    {EstimatePageComponent && <EstimatePageComponent />}
                </main>
                <FloatingBackButton />
                {window.location.hostname === 'localhost' && <DevNavigator />}
            </div>
        );
    }
    return <AppContentAuthenticated />;
};

export default function App() {
    // /sign-verify route — render customer form outside auth (link-only, no sidebar)
    if (IS_SIGN_VERIFY_ROUTE) {
        return (
            <ThemeProvider>
                <SignVerifyRenderer />
            </ThemeProvider>
        );
    }

    // Clean URL path routes (e.g. /estimate-tool, /map) — no auth, no CRM chrome
    if (CLEAN_PATH_PAGE) {
        return (
            <ThemeProvider>
                <CleanPathRenderer pageId={CLEAN_PATH_PAGE} />
            </ThemeProvider>
        );
    }

    return (
        <ThemeProvider>
            <LanguageProvider>
                <MockDatabaseProvider>
                    <NotificationProvider>
                        <PricingProvider>
                            <NavigationProvider>
                                <LoginBridge />
                            </NavigationProvider>
                        </PricingProvider>
                    </NotificationProvider>
                </MockDatabaseProvider>
            </LanguageProvider>
        </ThemeProvider>
    );
}
