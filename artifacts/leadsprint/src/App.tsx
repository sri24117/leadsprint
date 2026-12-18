import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { ClerkProvider, OrganizationSwitcher, SignIn, SignUp, useAuth, useClerk } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Building2,
  CalendarDays,
  ChevronsUpDown,
  CreditCard,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  PhoneCall,
  Plus,
  Settings,
  ShieldCheck,
  Users,
  UsersRound,
  Webhook,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  getGetAuthMeQueryKey,
  setActiveBusinessId,
  useGetAuthMe,
} from "@workspace/api-client-react";
import {
  Link,
  Redirect,
  Route,
  Router as WouterRouter,
  Switch,
  useLocation,
} from "wouter";
import { ErrorBoundary } from "@/components/error-boundary";
import { Button, Skeleton, initials } from "@/components/common";
import { resolveAuthMode } from "@/lib/authMode";
import NotFound from "@/pages/not-found";
import TodayPage from "@/pages/today";
import LeadsPage from "@/pages/leads";
import CallsPage from "@/pages/calls";
import AppointmentsPage from "@/pages/appointments";
import ReportsPage from "@/pages/reports";
import SettingsPage from "@/pages/settings";
import ContactsPage from "@/pages/contacts";
import TeamsPage from "@/pages/teams";
import BillingPage from "@/pages/billing";
import IntegrationsPage from "@/pages/integrations";
import BusinessesPage from "@/pages/businesses";
import AgentsPage from "@/pages/agents";
import LandingPage from "@/pages/landing";
import { useBusinesses } from "@/lib/multiBusinessApi";

const queryClient = new QueryClient();

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const navGroups: NavGroup[] = [
  {
    label: "Work",
    items: [
      { href: "/workspace", label: "Dashboard", icon: LayoutDashboard },
      { href: "/workspace/leads", label: "Leads", icon: UsersRound },
      { href: "/workspace/calls", label: "Calls", icon: PhoneCall },
      {
        href: "/workspace/appointments",
        label: "Appointments",
        icon: CalendarDays,
      },
    ],
  },
  {
    label: "Agents & Stack",
    items: [
      { href: "/workspace/businesses", label: "Businesses", icon: Building2 },
      { href: "/workspace/agents", label: "AI Agents", icon: Bot },
      { href: "/workspace/integrations", label: "Integrations", icon: Webhook },
    ],
  },
  {
    label: "Manage",
    items: [
      { href: "/workspace/contacts", label: "Contacts", icon: UsersRound },
      { href: "/workspace/team", label: "Team & Roles", icon: Users },
      { href: "/workspace/billing", label: "Billing & Caps", icon: CreditCard },
    ],
  },
  {
    label: "Insights",
    items: [
      { href: "/workspace/reports", label: "Reports", icon: BarChart3 },
    ],
  },
];

const utilityItems: NavItem[] = [
  { href: "/product", label: "Product & Pricing", icon: Globe },
  { href: "/workspace/business-settings", label: "Settings", icon: Settings },
];

const pageMeta: Record<
  string,
  { eyebrow: string; title: string; description: string }
> = {
  "/workspace": {
    eyebrow: "Console",
    title: "Dashboard",
    description:
      "Review new leads, call outcomes, appointments, and follow-up work.",
  },
  "/workspace/calls": {
    eyebrow: "Console",
    title: "Call History",
    description: "Provider status, outcome, and follow-up for each call.",
  },
  "/workspace/contacts": {
    eyebrow: "Console",
    title: "Contacts",
    description:
      "Verified contact records, recipient timezones, and TCPA consent compliance.",
  },
  "/workspace/business-settings": {
    eyebrow: "Console",
    title: "Settings",
    description:
      "Quiet hours, regulatory compliance gates, webhook secrets, and phone numbers.",
  },
  "/workspace/leads": {
    eyebrow: "Console",
    title: "Leads",
    description: "Find the next best conversation.",
  },
  "/workspace/appointments": {
    eyebrow: "Console",
    title: "Appointments",
    description: "Verified meetings, ready for the team.",
  },
  "/workspace/reports": {
    eyebrow: "Console",
    title: "Reports",
    description: "A grounded view of your weekly operation.",
  },
  "/workspace/businesses": {
    eyebrow: "Portfolio",
    title: "Businesses",
    description: "Switch between isolated client businesses or launch a new workspace from an industry blueprint.",
  },
  "/workspace/agents": {
    eyebrow: "Voice AI",
    title: "AI Agents Studio",
    description: "Configure per-business AI voice agents, scripts, provider bindings, and lead-source routing.",
  },
  "/workspace/integrations": {
    eyebrow: "Agents & Stack",
    title: "Integrations & Agent Connectors",
    description: "Connect voice AI engines, calendars, CRMs, field-service apps, and signed lead-source webhooks per business.",
  },
  "/workspace/team": {
    eyebrow: "Manage",
    title: "Team & Roles",
    description: "Workspace members, invitations, and role-based permissions.",
  },
  "/workspace/billing": {
    eyebrow: "Manage",
    title: "Billing & Usage Caps",
    description: "Monthly voice minute metering, hard caps, and Stripe subscription plans.",
  },
};

// Local development shortcut
const rawClerkKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY?.trim();
const clerkPubKey = rawClerkKey
  ? publishableKeyFromHost(window.location.hostname, rawClerkKey)
  : "";

const AUTH_MODE = resolveAuthMode({
  demoFlag: import.meta.env.VITE_LEADSPRINT_DEMO_AUTH,
  clerkKey: clerkPubKey,
  isProd: import.meta.env.PROD,
});
const DEMO_AUTH = AUTH_MODE === "demo";
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

function useClerkSignOutAction() {
  const { signOut } = useClerk();
  return (redirectUrl: string) => signOut({ redirectUrl });
}

function useDemoSignOutAction() {
  return async (_redirectUrl: string) => {};
}

const useSignOutAction = DEMO_AUTH
  ? useDemoSignOutAction
  : useClerkSignOutAction;

function DemoAuthBanner() {
  if (!DEMO_AUTH) return null;
  return (
    <div
      className="flex items-center justify-center gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--accent))/0.10] px-4 py-1.5 text-center text-xs font-semibold tracking-wide text-[hsl(var(--primary))]"
      data-testid="banner-demo-auth"
    >
      <ShieldCheck size={13} /> LeadSprint Demo Workspace — Local
      environment active
    </div>
  );
}

function BusinessWorkspaceSwitcher({ activeName, activeId }: { activeName: string; activeId?: string }) {
  const [open, setOpen] = useState(false);
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const businessesQuery = useBusinesses();
  const list = businessesQuery.data?.businesses ?? [];

  const handleSelect = (businessId: string) => {
    setOpen(false);
    if (businessId === activeId) return;
    setActiveBusinessId(businessId);
    qc.clear();
  };

  return (
    <div className="relative mt-4 px-1" data-testid="business-switcher">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-[hsl(var(--sidebar-border))] bg-[hsl(var(--card))] px-2.5 py-2 text-left transition-colors hover:bg-[hsl(var(--muted))/0.6]"
        data-testid="button-business-switcher"
      >
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[hsl(var(--primary))/0.12] text-[hsl(var(--primary))]">
            <Building2 size={13} />
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-[hsl(var(--foreground))]">
              {activeName || "Workspace"}
            </p>
            <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">
              {list.length > 1 ? `${list.length} businesses` : "Switch or add business"}
            </p>
          </div>
        </div>
        <ChevronsUpDown size={13} className="shrink-0 text-[hsl(var(--muted-foreground))]" />
      </button>

      {open && (
        <div className="absolute left-1 right-1 z-40 mt-1.5 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-1.5 shadow-lg">
          <p className="px-2 py-1 text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
            Switch Business
          </p>
          <div className="max-h-56 space-y-0.5 overflow-y-auto">
            {list.map((biz) => {
              const selected = biz.id === activeId;
              return (
                <button
                  key={biz.id}
                  type="button"
                  onClick={() => handleSelect(biz.id)}
                  data-testid={`switcher-option-${biz.id}`}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                    selected
                      ? "bg-[hsl(var(--primary))/0.10] font-bold text-[hsl(var(--primary))]"
                      : "font-medium text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]"
                  }`}
                >
                  <span className="truncate">{biz.name}</span>
                  <span className="shrink-0 text-xs text-[hsl(var(--muted-foreground))]">
                    {biz.active_agent_count} AI
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-1 border-t border-[hsl(var(--border))] pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setLocation("/workspace/businesses");
              }}
              className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-[hsl(var(--primary))] hover:bg-[hsl(var(--muted))]"
              data-testid="button-switcher-manage-businesses"
            >
              <Plus size={12} /> Manage or add business
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Shell({ children, session }: { children: ReactNode; session: any }) {
  const [location, setLocation] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const signOutAction = useSignOutAction();
  const meta = pageMeta[location] ?? pageMeta["/workspace"];
  const user = session?.user;
  const business = session?.business;
  const handleSignOut = () =>
    signOutAction(basePath || "/").then(() => setLocation("/"));

  return (
    <div className="min-h-[100dvh] bg-[hsl(var(--background))] text-[hsl(var(--foreground))]">
      <aside
        className={`fixed inset-y-0 left-0 z-30 flex w-64 flex-col border-r border-[hsl(var(--sidebar-border))] bg-[hsl(var(--sidebar))] px-3 py-4 text-[hsl(var(--sidebar-foreground))] transition-transform duration-300 md:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between px-2">
          <Link
            href="/workspace"
            className="flex items-center gap-2.5"
            data-testid="link-brand"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]">
              <div className="flex items-end gap-0.5 h-3.5">
                <span className="w-0.5 bg-[hsl(var(--primary-foreground))] rounded-full h-1.5"></span>
                <span className="w-0.5 bg-[hsl(var(--primary-foreground))] rounded-full h-3.5"></span>
                <span className="w-0.5 bg-[hsl(var(--primary-foreground))] rounded-full h-2.5"></span>
              </div>
            </div>
            <span className="text-sm font-bold tracking-tight">
              LeadSprint
            </span>
          </Link>
          <button
            className="text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] md:hidden"
            onClick={() => setMobileOpen(false)}
            data-testid="button-close-menu"
          >
            <X size={18} />
          </button>
        </div>

        <BusinessWorkspaceSwitcher
          activeName={business?.name || "Workspace"}
          activeId={business?.id}
        />

        {!DEMO_AUTH && (
          <div className="mt-2 px-1" data-testid="clerk-org-switcher">
            <OrganizationSwitcher
              hidePersonal={false}
              afterSelectOrganizationUrl={`${basePath}/workspace`}
              afterCreateOrganizationUrl={`${basePath}/workspace`}
              appearance={{
                elements: {
                  rootBox: "w-full",
                  organizationSwitcherTrigger:
                    "w-full justify-between rounded-lg border border-[hsl(var(--sidebar-border))] px-2.5 py-1.5 text-xs font-semibold",
                },
              }}
            />
          </div>
        )}

        <nav
          className="mt-6 min-h-0 flex-1 space-y-2 overflow-y-auto px-1"
          aria-label="Main navigation"
        >
          {navGroups.map((group) => (
            <section
              key={group.label}
              aria-labelledby={`nav-group-${group.label.toLowerCase().replaceAll(" ", "-")}`}
            >
              <h2
                id={`nav-group-${group.label.toLowerCase().replaceAll(" ", "-")}`}
                className="px-3 text-xs font-semibold uppercase tracking-[.16em] text-[hsl(var(--muted-foreground))]"
              >
                {group.label}
              </h2>
              <div className="mt-1.5 space-y-0.5">
                {group.items.map((item) => {
                  const active = item.href === location;
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      data-testid={`link-nav-${item.label.toLowerCase().replaceAll(" ", "-")}`}
                      className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? "bg-[hsl(var(--primary))/0.10] text-[hsl(var(--primary))]"
                          : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
                      }`}
                    >
                      <Icon
                        size={16}
                        strokeWidth={active ? 2.2 : 1.6}
                        className={
                          active
                            ? "text-[hsl(var(--primary))]"
                            : "text-[hsl(var(--muted-foreground))] group-hover:text-[hsl(var(--foreground))]"
                        }
                      />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </nav>

        <div className="mt-auto border-t border-[hsl(var(--sidebar-border))] px-2 pt-4">
          <div className="space-y-0.5 pb-3">
            {utilityItems.map((item) => {
              const active = item.href === location;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  data-testid={`link-nav-${item.label.toLowerCase().replaceAll(" ", "-")}`}
                  className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-[hsl(var(--primary))/0.10] text-[hsl(var(--primary))]"
                      : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
                  }`}
                >
                  <Icon
                    size={16}
                    strokeWidth={active ? 2.2 : 1.6}
                    className={
                      active
                        ? "text-[hsl(var(--primary))]"
                        : "text-[hsl(var(--muted-foreground))] group-hover:text-[hsl(var(--foreground))]"
                    }
                  />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[hsl(var(--muted))] font-mono text-xs font-bold text-[hsl(var(--muted-foreground))]">
              {initials(user?.name || "Operator")}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-[hsl(var(--foreground))]">
                {user?.name || "Operator"}
              </p>
              <p className="truncate text-xs text-[hsl(var(--muted-foreground))] font-mono capitalize">
                {user?.role || "Operator"}
              </p>
            </div>
            <button
              className="text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--destructive))] transition"
              onClick={handleSignOut}
              data-testid="button-logout"
              title="Sign out"
            >
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      {mobileOpen && (
        <button
          className="fixed inset-0 z-20 bg-[hsl(var(--foreground))]/0.20 backdrop-blur-sm md:hidden"
          onClick={() => setMobileOpen(false)}
          data-testid="button-close-overlay"
          aria-label="Close menu"
        />
      )}

      <main className="min-h-[100dvh] md:pl-64">
        <DemoAuthBanner />

        <header className="sticky top-0 z-20 border-b border-[hsl(var(--border))]/60 bg-[hsl(var(--background))]/80 backdrop-blur-md">
          <div className="flex h-14 items-center px-5 sm:px-8">
            <button
              className="rounded-md p-1.5 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] md:hidden"
              onClick={() => setMobileOpen(true)}
              data-testid="button-open-menu"
            >
              <Menu size={18} />
            </button>
            <div className="ml-3 flex flex-col">
              <p className="text-xs font-bold uppercase tracking-[.16em] text-[hsl(var(--muted-foreground))]">
                {meta.eyebrow}
              </p>
              <p className="text-sm font-semibold tracking-tight text-[hsl(var(--foreground))]">
                {meta.title}
              </p>
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-[1500px] px-5 py-6 sm:px-8">
          {children}
        </div>
      </main>
    </div>
  );
}

function ClerkAuthGate({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  const auth = useGetAuthMe({
    query: {
      queryKey: getGetAuthMeQueryKey(),
      enabled: isLoaded && Boolean(isSignedIn),
    },
  });
  if (!isLoaded || (isSignedIn && auth.isLoading)) return <AuthSkeleton />;
  if (!isSignedIn) return <LandingPage />;
  if (auth.isError || !auth.data) return <AuthError error={auth.error} />;
  return <Shell session={auth.data}>{children}</Shell>;
}

function DemoAuthGate({ children }: { children: ReactNode }) {
  const auth = useGetAuthMe({ query: { queryKey: getGetAuthMeQueryKey() } });
  if (auth.isLoading) return <AuthSkeleton />;
  if (auth.isError || !auth.data) return <AuthError error={auth.error} />;
  return <Shell session={auth.data}>{children}</Shell>;
}

const AuthGate = DEMO_AUTH ? DemoAuthGate : ClerkAuthGate;

function AuthSkeleton() {
  return (
    <div className="min-h-[100dvh] bg-[hsl(var(--background))] p-8">
      <div className="mx-auto max-w-[1200px]">
        <Skeleton className="h-8 w-36" />
        <div className="mt-14 grid gap-5 sm:grid-cols-3">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
      </div>
    </div>
  );
}

function ProductShowcaseRoute() {
  return <LandingPage demoMode={DEMO_AUTH} />;
}

function AuthError({ error }: { error?: unknown }) {
  const signOutAction = useSignOutAction();
  const rawErr =
    (error as any)?.data?.detail ||
    (error as any)?.data?.error ||
    (error as any)?.message;
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[hsl(var(--background))] px-5">
      <div className="w-full max-w-[420px] rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-8 text-center">
        <AlertTriangle
          className="mx-auto text-[hsl(var(--destructive))]"
          size={24}
        />
        <h1 className="mt-4 text-xl font-bold">
          Workspace setup is incomplete
        </h1>
        <p className="mt-2 text-sm leading-6 text-[hsl(var(--muted-foreground))]">
          Your sign-in is valid, but the operator workspace could not be loaded.
          Try again or sign out.
        </p>
        {rawErr && (
          <div className="mt-4 rounded-lg bg-[hsl(var(--muted))/0.8] p-3 text-left font-mono text-xs text-[hsl(var(--muted-foreground))] break-words">
            {String(rawErr)}
          </div>
        )}
        <div className="mt-6 flex justify-center gap-2">
          <Button onClick={() => window.location.reload()} variant="primary">
            Try again
          </Button>
          <Button onClick={() => signOutAction(basePath || "/")}>
            Sign out
          </Button>
        </div>
      </div>
    </div>
  );
}

function AuthNotConfigured() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[hsl(var(--background))] px-5">
      <div
        className="w-full max-w-[460px] rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-8 text-center"
        data-testid="auth-not-configured"
      >
        <AlertTriangle
          className="mx-auto text-[hsl(var(--destructive))]"
          size={24}
        />
        <h1 className="mt-4 text-xl font-bold">Sign-in is not configured</h1>
        <p className="mt-2 text-sm leading-6 text-[hsl(var(--muted-foreground))]">
          This deployment was built without a Clerk publishable key, so nobody
          can sign in yet. The site operator needs to set{" "}
          <code className="font-mono">VITE_CLERK_PUBLISHABLE_KEY</code> as a{" "}
          <strong>build-time</strong> variable, set the server's{" "}
          <code className="font-mono">CLERK_SECRET_KEY</code> and{" "}
          <code className="font-mono">CLERK_PUBLISHABLE_KEY</code>, and
          redeploy.
        </p>
      </div>
    </div>
  );
}

function DemoAuthNotice() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[hsl(var(--background))] px-4">
      <div className="w-full max-w-[420px] rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-8 text-center">
        <ShieldCheck className="mx-auto text-[hsl(var(--primary))]" size={24} />
        <h1 className="mt-4 text-xl font-bold">Sign-in is disabled</h1>
        <p className="mt-2 text-sm leading-6 text-[hsl(var(--muted-foreground))]">
          This build runs in demo auth mode, so there is no Clerk instance to
          sign in to. The workspace opens directly against the seeded demo
          business.
        </p>
        <div className="mt-6 flex justify-center">
          <Link
            href="/workspace"
            className="inline-flex items-center justify-center rounded-lg bg-[hsl(var(--primary))] px-4 py-3 text-sm font-bold text-[hsl(var(--primary-foreground))]"
            data-testid="link-open-workspace"
          >
            Open workspace
          </Link>
        </div>
      </div>
    </div>
  );
}

function ClerkSignInPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[hsl(var(--background))] px-4">
      <SignIn
        routing="path"
        path={`${basePath}/sign-in`}
        signUpUrl={`${basePath}/sign-up`}
      />
    </div>
  );
}

function ClerkSignUpPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[hsl(var(--background))] px-4">
      <SignUp
        routing="path"
        path={`${basePath}/sign-up`}
        signInUrl={`${basePath}/sign-in`}
      />
    </div>
  );
}

const SignInPage = DEMO_AUTH ? DemoAuthNotice : ClerkSignInPage;
const SignUpPage = DEMO_AUTH ? DemoAuthNotice : ClerkSignUpPage;

function ClerkHomeRoute() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) {
    return (
      <div className="min-h-[100dvh] bg-[hsl(var(--background))] p-8">
        <Skeleton className="mx-auto h-8 max-w-[1200px]" />
      </div>
    );
  }
  return isSignedIn ? <Redirect to="/workspace" /> : <LandingPage />;
}

function DemoHomeRoute() {
  return <Redirect to="/workspace" />;
}

const HomeRoute = DEMO_AUTH ? DemoHomeRoute : ClerkHomeRoute;

function WorkspaceRoute() {
  return (
    <ErrorBoundary>
      <AuthGate>
        <Switch>
          <Route path="/workspace" component={TodayPage} />
          <Route path="/workspace/calls" component={CallsPage} />
          <Route path="/workspace/contacts" component={ContactsPage} />
          <Route path="/workspace/leads" component={LeadsPage} />
          <Route path="/workspace/appointments" component={AppointmentsPage} />
          <Route path="/workspace/business-settings" component={SettingsPage} />
          <Route path="/workspace/reports" component={ReportsPage} />
          <Route path="/workspace/businesses" component={BusinessesPage} />
          <Route path="/workspace/agents" component={AgentsPage} />
          <Route path="/workspace/integrations" component={IntegrationsPage} />
          <Route path="/workspace/team" component={TeamsPage} />
          <Route path="/workspace/billing" component={BillingPage} />
          <Route component={NotFound} />
        </Switch>
      </AuthGate>
    </ErrorBoundary>
  );
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const queryClient = useQueryClient();
  const previousUserId = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (
        previousUserId.current !== undefined &&
        previousUserId.current !== userId
      )
        queryClient.clear();
      previousUserId.current = userId;
    });
    return unsubscribe;
  }, [addListener, queryClient]);

  return null;
}

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: "#347f9b",
    colorForeground: "#142b36",
    colorMutedForeground: "#607681",
    colorDanger: "#d6383e",
    colorBackground: "#ffffff",
    colorInput: "#d5e3e8",
    colorInputForeground: "#142b36",
    colorNeutral: "#d5e3e8",
    fontFamily: "Inter, sans-serif",
    borderRadius: "0.5rem",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox: "bg-[#ffffff] rounded-xl w-[440px] max-w-full overflow-hidden",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "text-[#142b36]",
    headerSubtitle: "text-[#607681]",
    socialButtonsBlockButtonText: "text-[#142b36]",
    formFieldLabel: "text-[#142b36]",
    footerActionLink: "text-[#347f9b]",
    footerActionText: "text-[#607681]",
    dividerText: "text-[#607681]",
    identityPreviewEditButton: "text-[#347f9b]",
    formFieldSuccessText: "text-[#23875b]",
    alertText: "text-[#d6383e]",
    logoBox: "mb-4",
    logoImage: "h-10 w-10 rounded-xl",
    socialButtonsBlockButton: "border-[#d5e3e8] bg-white hover:bg-[#edf5f7]",
    formButtonPrimary: "bg-[#347f9b] hover:bg-[#5b48d9]",
    formFieldInput: "border-[#d5e3e8] bg-white text-[#142b36]",
    footerAction: "bg-transparent",
    dividerLine: "bg-[#d5e3e8]",
    alert: "border-[#f9d6d3] bg-[#fdf4f1]",
    otpCodeFieldInput: "border-[#d5e3e8] bg-white text-[#142b36]",
    formFieldRow: "text-[#142b36]",
    main: "bg-transparent",
  },
};

function Router() {
  return (
    <Switch>
      <Route path="/product" component={ProductShowcaseRoute} />
      <Route path="/sign-in/*?" component={SignInPage} />
      <Route path="/sign-up/*?" component={SignUpPage} />
      <Route path="/" component={HomeRoute} />
      <Route component={WorkspaceRoute} />
    </Switch>
  );
}

function ClerkApp() {
  const [, setLocation] = useLocation();
  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={{
        signIn: {
          start: {
            title: "Welcome back",
            subtitle: "Sign in to access your workspace",
          },
        },
        signUp: {
          start: {
            title: "Create your workspace",
            subtitle: "Start your LeadSprint operation",
          },
        },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <Router />
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function DemoApp() {
  return (
    <QueryClientProvider client={queryClient}>
      <Router />
    </QueryClientProvider>
  );
}

function App() {
  if (AUTH_MODE === "unconfigured") return <AuthNotConfigured />;
  return (
    <WouterRouter base={basePath}>
      {DEMO_AUTH ? <DemoApp /> : <ClerkApp />}
    </WouterRouter>
  );
}

export default App;
