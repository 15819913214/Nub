import React, { Suspense, lazy } from 'react';
import { Route, Router, Switch, useLocation } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { NubProvider } from './store/NubContext';
import { AppShell } from './layout/AppShell';

const LandingPage = lazy(() =>
  import('./landing/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const WidgetWindowPage = lazy(() =>
  import('./views/WidgetWindowPage').then((m) => ({ default: m.WidgetWindowPage }))
);
const QuickCaptureWindowPage = lazy(() =>
  import('./views/QuickCaptureWindowPage').then((m) => ({ default: m.QuickCaptureWindowPage }))
);
const DockBarWindowPage = lazy(() =>
  import('./views/DockBarWindowPage').then((m) => ({ default: m.DockBarWindowPage }))
);
const ReminderToastWindowPage = lazy(() =>
  import('./views/ReminderToastWindowPage').then((m) => ({ default: m.ReminderToastWindowPage }))
);

const PageFallback: React.FC = () => {
  const isWidget =
    typeof window !== 'undefined' &&
    (window.location.pathname.startsWith('/widget/') || window.location.hash.startsWith('#/widget/'));
  if (isWidget) {
    return <div className="h-screen w-screen bg-transparent" />;
  }
  return (
    <div
      className="h-screen w-screen flex items-center justify-center text-xs"
      style={{ background: 'var(--surface)', color: 'var(--on-surface-variant)' }}
    >
      正在加载 Nub…
    </div>
  );
};

const WorkspaceApp: React.FC = () => (
  <NubProvider>
    <AppShell />
  </NubProvider>
);

const AppRoutes: React.FC = () => {
  const [, setLocation] = useLocation();
  const enterApp = () => setLocation('/app');

  return (
    <Suspense fallback={<PageFallback />}>
      <Switch>
        <Route path="/">{() => <LandingPage onEnterApp={enterApp} />}</Route>
        <Route path="/app" component={WorkspaceApp} />
        <Route path="/app/:rest*" component={WorkspaceApp} />
        <Route path="/widget/sticky/:id" component={WidgetWindowPage} />
        <Route path="/widget/capture" component={QuickCaptureWindowPage} />
        <Route path="/widget/dock-bar/:edge" component={DockBarWindowPage} />
        <Route path="/widget/reminder" component={ReminderToastWindowPage} />
        <Route>{() => <LandingPage onEnterApp={enterApp} />}</Route>
      </Switch>
    </Suspense>
  );
};

export const App: React.FC = () => {
  const useHash =
    typeof window !== 'undefined' && window.location.hostname.endsWith('github.io');

  return useHash ? (
    <Router hook={useHashLocation}>
      <AppRoutes />
    </Router>
  ) : (
    <AppRoutes />
  );
};
