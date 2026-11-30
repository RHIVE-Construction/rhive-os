
import React from 'react';

// Import all page components
import LoginPage from './pages/LoginPage';
import PublicHomepage from './pages/PublicHomepage'; // P-00
import PublicHomepageV2 from './pages/PublicHomepageV2'; // P-00-V2
import PublicHomepageV3 from './pages/PublicHomepageV3'; // P-00-V3
import CurrentWebsitePage from './pages/CurrentWebsitePage'; // P-00a
import Web2Page from './pages/Web2Page'; // P-00b
import AboutUsPage from './pages/AboutUsPage'; // P-01
import OurServicesPage from './pages/OurServicesPage'; // P-02
import AsphaltRoofingPage from './pages/AsphaltRoofingPage'; // P-02a
import MembraneRoofingPage from './pages/MembraneRoofingPage'; // P-02b
import GuttersPage from './pages/GuttersPage'; // P-02c
import IceManagementPage from './pages/IceManagementPage'; // P-02d
import RoofComponentsPage from './pages/RoofComponentsPage'; // P-02e
import Tpo60Page from './pages/Tpo60Page'; // P-02b-1
import Tpo80Page from './pages/Tpo80Page'; // P-02b-2
import PvcPage from './pages/PvcPage'; // P-02b-3
import DurationPerformancePage from './pages/DurationPerformancePage'; // P-02a-1
import DurationFlexPage from './pages/DurationFlexPage'; // P-02a-2
import DesignerPackagePage from './pages/DesignerPackagePage'; // P-02a-3
import PremiumDesignerPackagePage from './pages/PremiumDesignerPackagePage'; // P-02a-4
import DurationSpecificationPrint from './pages/DurationSpecificationPrint'; // P-02a-SPEC
import ScopeOfWorkPage from './pages/ScopeOfWorkPage'; // P-Scope
import OurProcessPage from './pages/OurProcessPage'; // P-03
import FinancingPage from './pages/FinancingPage'; // P-04
import ContactPage from './pages/ContactPage'; // P-05
import PasswordResetPage from './pages/PasswordResetPage'; // P-07
import ContractorSignupPage from './pages/ContractorSignupPage'; // P-09
import PublicCareersPage from './pages/PublicCareersPage'; // P-10
import JobApplicationPage from './pages/JobApplicationPage'; // P-11
import EmployeeHomepage from './pages/EmployeeHomepage'; // E-01
import CustomerInputPage from './pages/CustomerInputPage'; // E-02a
import EmployeePipelinePage from './pages/EmployeePipelinePage'; // E-05
import IncomeActionatorPage from './pages/IncomeActionatorPage'; // E-16
import CommissionCompassPage from './pages/CommissionCompassPage'; // E-17
import JobCostingPage from './pages/JobCostingPage'; // E-COSTING
import ReportingPage from './pages/ReportingPage'; // E-18
import EmployeeInfoPage from './pages/EmployeeInfoPage'; // E-21
import EmployeeTimeoffPage from './pages/EmployeeTimeoffPage'; // E-22 / E-04
import EstimateToolPage from './pages/EstimateToolPage'; // E-27 / P-12 (CRM variant — uses NavigationContext)
import EstimateToolPublicPage from './pages/EstimateToolPublicPage'; // estimate-tool (public clean URL — context-free)
import EstimatePricingPage from './pages/EstimatePricingPage'; // A-03
import EstimateBackendApiPage from './pages/EstimateBackendApiPage'; // A-04
import QuoteBuilderToolPage from './pages/QuoteBuilderToolPage'; // E-23
import LineItemCatalogPage from './pages/LineItemCatalogPage'; // A-05 / E-19
import LineItemProfilePage from './pages/LineItemProfilePage'; // A-06 / E-20
import ContactsVendorsPage from './pages/ContactsVendorsPage'; // E-24 (legacy placeholder)
import ContactsListPage from './pages/ContactsListPage';
import AccountsListPage from './pages/AccountsListPage';
import ContactVendorProfilePage from './pages/ContactVendorProfilePage'; // E-25
import CustomersPortalPage from './pages/CustomersPortalPage'; // E-CUSTOMERS
import PeoplePage from './pages/PeoplePage'; // E-PEOPLE
import InboxPage from './pages/InboxPage'; // E-INBOX
import CrmCustomizePage from './pages/CrmCustomizePage'; // A-CUSTOMIZE
import AutomationsPage from './pages/AutomationsPage'; // A-AUTOMATIONS
import TasksPage from './pages/TasksPage'; // E-TASKS
import CalendarPage from './pages/CalendarPage'; // E-04
import CompanyPage from './pages/CompanyPage';
import PropertyProfilePage from './pages/PropertyProfilePage'; // E-12 Property Profile
import PropertyPage from './pages/PropertyPage'; // E-12 Fallback List
import WeatherGuideWidgetPage from './pages/WeatherGuideWidgetPage'; // E-38
import CustomerProjectMapPage from './pages/CustomerProjectMapPage'; // E-06
import CustomerHomepage from './pages/CustomerHomepage'; // C-01
import CustomerDashboard from './pages/CustomerDashboard'; // C-02
import CustomerProjectProfilePage from './pages/CustomerProjectProfilePage'; // C-03
import ProjectProfilePage from './pages/ProjectProfilePage';
import ContractorHomepage from './pages/ContractorHomepage'; // CO-01
import ContractorAdminPanelPage from './pages/ContractorAdminPanelPage'; // CO-03
import ContractorFinancialsPage from './pages/ContractorFinancialsPage'; // CO-07
import NewProjectBidsPage from './pages/NewProjectBidsPage'; // CO-05
import SupplierHomepage from './pages/SupplierHomepage'; // S-01
import SupplierProfilePage from './pages/SupplierProfilePage'; // S-04
import UserManagementPage from './pages/UserManagementPage'; // A-02
import UserProfilePage from './pages/UserProfilePage'; // A-02-profile
import AdminDashboardPage from './pages/AdminDashboardPage'; // A-01
import RoleManagementPage from './pages/RoleManagementPage'; // SA-01
import CustomerTrackerPage from './pages/CustomerTrackerPage'; // C-Tracker
// Removed SimulationGuidePage import
import RHIVEBrandingPage from './pages/RHIVEBrandingPage'; // E-39
import InsurancePage from './pages/InsurancePage'; // P-13
import InsuranceFaqPage from './pages/InsuranceFaqPage'; // P-15
import PreConversionRecordPage from './pages/PreConversionRecordPage'; // (Simulation)
import UniversalLandingPage from './pages/UniversalLandingPage'; // P-Landing
import MaintenancePage from './pages/MaintenancePage'; // P-14
import FirestoreDebugPage from './pages/FirestoreDebugPage'; // DEBUG
import InternalBpmPage from './pages/InternalBpmPage'; // INTERNAL-BPM (/map)
import CustomerSignVerifyPage from './pages/CustomerSignVerifyPage'; // CUSTOMER-SIGN-VERIFY (link-only)
import PrivacyPolicyPage from './pages/PrivacyPolicyPage'; // P-PRIVACY / P-TERMS

// New SEO landing pages
import ResidentialReplacementServicePage from './pages/ResidentialReplacementServicePage';
import CommercialFlatRoofingServicePage from './pages/CommercialFlatRoofingServicePage';
import RoofingAccessoriesPage from './pages/RoofingAccessoriesPage';
import ZeroSurprisesPricingPage from './pages/ZeroSurprisesPricingPage';
import SandyServiceAreaPage from './pages/SandyServiceAreaPage';
import WestJordanServiceAreaPage from './pages/WestJordanServiceAreaPage';
import SaltLakeCityServiceAreaPage from './pages/SaltLakeCityServiceAreaPage';
import BountifulServiceAreaPage from './pages/BountifulServiceAreaPage';
import ClearfieldServiceAreaPage from './pages/ClearfieldServiceAreaPage';
import CottonwoodHeightsServiceAreaPage from './pages/CottonwoodHeightsServiceAreaPage';
import DraperServiceAreaPage from './pages/DraperServiceAreaPage';
import HerrimanServiceAreaPage from './pages/HerrimanServiceAreaPage';
import HolladayServiceAreaPage from './pages/HolladayServiceAreaPage';
import KearnsServiceAreaPage from './pages/KearnsServiceAreaPage';
import LaytonServiceAreaPage from './pages/LaytonServiceAreaPage';
import MagnaServiceAreaPage from './pages/MagnaServiceAreaPage';
import MidvaleServiceAreaPage from './pages/MidvaleServiceAreaPage';
import MillcreekServiceAreaPage from './pages/MillcreekServiceAreaPage';
import MurrayServiceAreaPage from './pages/MurrayServiceAreaPage';
import NorthSaltLakeServiceAreaPage from './pages/NorthSaltLakeServiceAreaPage';
import OgdenServiceAreaPage from './pages/OgdenServiceAreaPage';
import ParkCityServiceAreaPage from './pages/ParkCityServiceAreaPage';
import SouthJordanServiceAreaPage from './pages/SouthJordanServiceAreaPage';
import SugarHouseServiceAreaPage from './pages/SugarHouseServiceAreaPage';
import TaylorsvilleServiceAreaPage from './pages/TaylorsvilleServiceAreaPage';
import TooeleServiceAreaPage from './pages/TooeleServiceAreaPage';
import WestValleyCityServiceAreaPage from './pages/WestValleyCityServiceAreaPage';
import FaqHubPage from './pages/FaqHubPage';
import BlogIndexPage from './pages/BlogIndexPage';
import BlogReplacementCostPage from './pages/BlogReplacementCostPage';
import BlogIceDamsPage from './pages/BlogIceDamsPage';
import BlogInsuranceClaimsPage from './pages/BlogInsuranceClaimsPage';
import BlogOcGafShinglesPage from './pages/BlogOcGafShinglesPage';
import BlogTpoPvcPage from './pages/BlogTpoPvcPage';
import BlogDiyChecklistPage from './pages/BlogDiyChecklistPage';
import BlogFemaleLeadershipPage from './pages/BlogFemaleLeadershipPage';
import BlogSeamlessGuttersPage from './pages/BlogSeamlessGuttersPage';
import BlogSolarPanelsPage from './pages/BlogSolarPanelsPage';
import BlogReputableContractorPage from './pages/BlogReputableContractorPage';
import DynamicBlogPostPage from './pages/DynamicBlogPostPage';

// Specific stage pages
import LeadPage from './pages/LeadPage'; // E-26
import QuotePage from './pages/QuotePage'; // E-28
import SignAndVerifyPage from './pages/SignAndVerifyPage'; // E-29
import SchedulePage from './pages/SchedulePage'; // E-30
import PreInstallationPage from './pages/PreInstallationPage'; // E-31
import InstallPage from './pages/InstallPage'; // E-32
import PunchListPage from './pages/PunchListPage'; // E-33
import InvoicingPage from './pages/InvoicingPage'; // E-34
import PaymentsModularPage from './pages/PaymentsModularPage'; // E-35
import CompletedPage from './pages/CompletedPage'; // E-36
import PastCustomerPage from './pages/PastCustomerPage'; // E-37

import TrashBinPage from './pages/TrashBinPage'; // E-TRASH
import UserActivityLogPage from './pages/UserActivityLogPage'; // A-LOGS

const Placeholder = ({ name }: { name: string }) => (
  <div className="p-10 text-white font-mono">
    <h1 className="text-2xl font-bold text-[#ec028b] mb-4">{name}</h1>
    <p className="text-gray-400">Design Mockup: This module is currently under construction for original design verification.</p>
  </div>
);

export const pageComponentMap: Record<string, React.FC> = {
  // Public
  'P-00': PublicHomepageV3,
  'P-00-V2': PublicHomepageV2,
  'P-00-V3': PublicHomepageV3,
  'P-00a': CurrentWebsitePage,
  'P-00b': Web2Page,
  'P-01': AboutUsPage,
  'P-02': OurServicesPage,
  'P-02a': AsphaltRoofingPage,
  'P-02a-1': DurationPerformancePage,
  'P-02a-2': DurationFlexPage,
  'P-02a-3': DesignerPackagePage,
  'P-02a-4': PremiumDesignerPackagePage,
  'P-02a-SPEC': DurationSpecificationPrint,
  'P-Scope': ScopeOfWorkPage,
  'P-02b': MembraneRoofingPage,
  'P-02b-1': Tpo60Page,
  'P-02b-2': Tpo80Page,
  'P-02b-3': PvcPage,
  'P-02c': GuttersPage,
  'P-02d': IceManagementPage,
  'P-02e': RoofComponentsPage,
  'P-03': OurProcessPage,
  'P-05': ContactPage,
  'P-06': LoginPage,
  'P-07': PasswordResetPage,
  'P-04': FinancingPage,
  'P-09': ContractorSignupPage,
  'P-10': PublicCareersPage,
  'P-11': JobApplicationPage,
  'estimate-tool': EstimateToolPublicPage, // Canonical key — maps to /estimate-tool clean URL (context-free)
  'P-12': EstimateToolPage,                // Alias kept for backward-compat (setActivePageId call sites, CRM users)
  'P-13': InsurancePage,
  'P-14': MaintenancePage,
  'P-15': InsuranceFaqPage,
  'P-Landing': UniversalLandingPage,

  // New SEO pages mapping
  'P-SEO-RESIDENTIAL': ResidentialReplacementServicePage,
  'P-SEO-COMMERCIAL':  CommercialFlatRoofingServicePage,
  'P-SEO-ACCESSORIES': RoofingAccessoriesPage,
  'P-SEO-PRICING':     ZeroSurprisesPricingPage,
  'P-SEO-SANDY':       SandyServiceAreaPage,
  'P-SEO-WESTJORDAN':  WestJordanServiceAreaPage,
  'P-SEO-SLC':         SaltLakeCityServiceAreaPage,
  'P-SEO-BOUNTIFUL':   BountifulServiceAreaPage,
  'P-SEO-CLEARFIELD':  ClearfieldServiceAreaPage,
  'P-SEO-COTTONWOOD':  CottonwoodHeightsServiceAreaPage,
  'P-SEO-DRAPER':      DraperServiceAreaPage,
  'P-SEO-HERRIMAN':    HerrimanServiceAreaPage,
  'P-SEO-HOLLADAY':    HolladayServiceAreaPage,
  'P-SEO-KEARNS':      KearnsServiceAreaPage,
  'P-SEO-LAYTON':      LaytonServiceAreaPage,
  'P-SEO-MAGNA':       MagnaServiceAreaPage,
  'P-SEO-MIDVALE':     MidvaleServiceAreaPage,
  'P-SEO-MILLCREEK':   MillcreekServiceAreaPage,
  'P-SEO-MURRAY':      MurrayServiceAreaPage,
  'P-SEO-NSL':         NorthSaltLakeServiceAreaPage,
  'P-SEO-OGDEN':       OgdenServiceAreaPage,
  'P-SEO-PARKCITY':    ParkCityServiceAreaPage,
  'P-SEO-SOUTHJORDAN': SouthJordanServiceAreaPage,
  'P-SEO-SUGARHOUSE':  SugarHouseServiceAreaPage,
  'P-SEO-TAYLORSVILLE': TaylorsvilleServiceAreaPage,
  'P-SEO-TOOELE':      TooeleServiceAreaPage,
  'P-SEO-WESTVALLEY':  WestValleyCityServiceAreaPage,
  'P-SEO-FAQ':         FaqHubPage,
  'P-SEO-BLOG-INDEX':  BlogIndexPage,
  'P-SEO-BLOG-1':      BlogReplacementCostPage,
  'P-SEO-BLOG-2':      BlogIceDamsPage,
  'P-SEO-BLOG-3':      BlogInsuranceClaimsPage,
  'P-SEO-BLOG-4':      BlogOcGafShinglesPage,
  'P-SEO-BLOG-5':      BlogTpoPvcPage,
  'P-SEO-BLOG-6':      BlogDiyChecklistPage,
  'P-SEO-BLOG-7':      BlogFemaleLeadershipPage,
  'P-SEO-BLOG-8':      BlogSeamlessGuttersPage,
  'P-SEO-BLOG-9':      BlogSolarPanelsPage,
  'P-SEO-BLOG-10':     BlogReputableContractorPage,
  'P-SEO-BLOG-11':     () => <DynamicBlogPostPage slug="roof-repair-vs-full-replacement-utah-guide" />,
  'P-SEO-BLOG-12':     () => <DynamicBlogPostPage slug="unfinished-roof-contractor-ghosted-utah-recourse" />,
  'P-SEO-BLOG-13':     () => <DynamicBlogPostPage slug="how-long-does-roof-replacement-take-utah" />,
  'P-SEO-BLOG-14':     () => <DynamicBlogPostPage slug="how-do-i-know-if-insurance-covers-roof-repair-utah" />,
  'P-SEO-BLOG-15':     () => <DynamicBlogPostPage slug="how-do-i-know-if-insurance-covers-full-roof-replacement-utah" />,
  'P-SEO-BLOG-16':     () => <DynamicBlogPostPage slug="roof-replacement-financing-financial-assistance-utah" />,
  'P-SEO-BLOG-17':     () => <DynamicBlogPostPage slug="fastest-emergency-roof-repair-salt-lake-city-utah" />,
  'P-SEO-BLOG-18':     () => <DynamicBlogPostPage slug="what-to-check-on-roof-after-hail-storm-utah" />,
  'P-SEO-BLOG-19':     () => <DynamicBlogPostPage slug="navigating-roofing-insurance-claims-salt-lake-city-utah" />,
  'P-SEO-BLOG-20':     () => <DynamicBlogPostPage slug="asphalt-shingle-granule-loss-causes-remedies" />,
  'P-SEO-BLOG-21':     () => <DynamicBlogPostPage slug="commercial-tpo-vs-pvc-roofing-utah-guide" />,
  'P-SEO-BLOG-22':     () => <DynamicBlogPostPage slug="roofing-insurance-claims-utah-wind-hail-guide" />,
  'P-SEO-BLOG-23':     () => <DynamicBlogPostPage slug="rhive-abundance-feature-local-utah-businesses" />,
  'P-SEO-BLOG-24':     () => <DynamicBlogPostPage slug="rhive-abundance-network-community-referrals" />,
  'P-SEO-BLOG-25':     () => <DynamicBlogPostPage slug="roof-insurance-claims-utah-step-by-step-guide" />,
  'P-SEO-BLOG-26':     () => <DynamicBlogPostPage slug="roof-replacement-financing-utah-options" />,
  'P-SEO-BLOG-27':     () => <DynamicBlogPostPage slug="ice-dam-prevention-mitigation-utah-guide" />,
  'P-SEO-BLOG-28':     () => <DynamicBlogPostPage slug="hail-damage-insurance-claims-utah-inspection-guide" />,
  'P-SEO-BLOG-29':     () => <DynamicBlogPostPage slug="top-rated-roofing-contractor-bountiful-ut" />,
  'P-SEO-BLOG-30':     () => <DynamicBlogPostPage slug="rhive-fall-roof-maintenance-guide-utah" />,
    'P-SEO-BLOG-31':     () => <DynamicBlogPostPage slug="utah-services-by-rhive" />,
  'P-SEO-BLOG-32':     () => <DynamicBlogPostPage slug="owens-corning-duration-vs-duration-flex-utah" />,
  'P-SEO-BLOG-33':     () => <DynamicBlogPostPage slug="commercial-tpo-vs-pvc-flat-roofing-utah" />,
  'P-SEO-BLOG-34':     () => <DynamicBlogPostPage slug="seamless-aluminum-gutters-leaf-protection-utah" />,
  'P-SEO-BLOG-35':     () => <DynamicBlogPostPage slug="solar-panel-detach-reset-roof-replacement-utah" />,
  'P-SEO-BLOG-36':     () => <DynamicBlogPostPage slug="roofing-contractor-south-jordan-ut" />,
  // Admin (Employee World Section 1)
  'A-01': AdminDashboardPage,
  'A-02': UserManagementPage,
  'A-02-profile': UserProfilePage,
  'A-LOGS': UserActivityLogPage,
  'A-03': EstimatePricingPage,
  'A-04': EstimateBackendApiPage,
  'A-05': LineItemCatalogPage,
  'A-06': LineItemProfilePage,
  'A-CUSTOMIZE': CrmCustomizePage,
  'A-AUTOMATIONS': AutomationsPage,

  // Employee (Employee World Section 2)
  'E-01': EmployeeHomepage,
  'E-02a': CustomerInputPage,
  'E-CUSTOMERS': CustomersPortalPage,
  'E-PEOPLE': PeoplePage,
  'E-INBOX': InboxPage,
  'E-TASKS': TasksPage,
  'E-TEMP': PreConversionRecordPage,
  'E-03': () => <Placeholder name="AI ASSISTANT (GLOBAL)" />,
  'E-04': CalendarPage,
  'E-05': EmployeePipelinePage,
  'E-06': CustomerProjectMapPage,
  'E-07': AccountsListPage,
  'E-08': CompanyPage,
  'E-09': () => <Placeholder name="MY CONTACTS (CRM)" />,
  'E-10': ContactVendorProfilePage,
  'E-11': PropertyPage,
  'E-12': PropertyProfilePage,
  'E-14': () => <Placeholder name="PROJECT HUB" />,
  'E-15': ProjectProfilePage,
  'E-16': IncomeActionatorPage,
  'E-17': CommissionCompassPage,
  'E-COSTING': JobCostingPage,
  'E-18': ReportingPage,
  'E-19': LineItemCatalogPage,
  'E-20': LineItemProfilePage,
  'E-21': EmployeeInfoPage,
  'E-22': EmployeeTimeoffPage,
  'E-21a': () => <Placeholder name="EMPLOYEE PROFILE" />, // Added a missing slot
  'E-23': QuoteBuilderToolPage,
  'E-24': ContactsListPage,
  'E-25': ContactVendorProfilePage,
  'E-26': LeadPage,
  'E-27': EstimateToolPage,  // Sidebar entry (employee route — aliases to estimate-tool)
  'E-28': QuotePage,
  'E-29': SignAndVerifyPage,
  'E-30': SchedulePage,
  'E-31': PreInstallationPage,
  'E-32': InstallPage,
  'E-33': PunchListPage,
  'E-34': InvoicingPage,
  'E-35': PaymentsModularPage,
  'E-36': CompletedPage,
  'E-37': PastCustomerPage,
  'E-38': WeatherGuideWidgetPage,
  'E-39': RHIVEBrandingPage,

  // Trash Bin
  'E-TRASH': TrashBinPage,

  // Customer
  'C-01': CustomerHomepage,
  'C-02': CustomerDashboard,
  'C-Tracker': CustomerTrackerPage,
  'C-03': CustomerProjectProfilePage,
  'C-04': () => <Placeholder name="MY PROFILE" />,

  // Contractor
  'CO-01': ContractorHomepage,
  'CO-02': () => <Placeholder name="ONBOARDING" />,
  'CO-03': ContractorAdminPanelPage,
  'CO-04': () => <Placeholder name="MY SERVICES & PRICING" />,
  'CO-05': NewProjectBidsPage,
  'CO-06': () => <Placeholder name="MY JOBS" />,
  'CO-07': ContractorFinancialsPage,
  'CO-08': () => <Placeholder name="Contractor Map" />,

  // Supplier
  'S-01': SupplierHomepage,
  'S-02': () => <Placeholder name="MY PRICE LISTS" />,
  'S-03': () => <Placeholder name="PURCHASE ORDERS" />,
  'S-04': SupplierProfilePage,

  // Simulation
  'SA-01': RoleManagementPage,

  // Internal (Hidden) — not in navigation, accessible via /map path only
  'INTERNAL-BPM': InternalBpmPage,

  // Customer-facing Sign & Verify form — accessible via link only (no sidebar, no auth required)
  'CUSTOMER-SIGN-VERIFY': CustomerSignVerifyPage,

  // TCR 10DLC Compliance & Privacy Policy Pages
  'P-PRIVACY': PrivacyPolicyPage,
  'P-TERMS': PrivacyPolicyPage,

};
