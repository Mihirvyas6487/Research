import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { BrainPage } from './pages/BrainPage';
import { BriefDetailPage } from './pages/BriefDetailPage';
import { ClustersPage } from './pages/ClustersPage';
import { DashboardPage } from './pages/DashboardPage';
import { ExplorePage } from './pages/ExplorePage';
import { GoldenSetPage } from './pages/GoldenSetPage';
import { KillLogPage } from './pages/KillLogPage';
import { LoginPage } from './pages/LoginPage';
import { ManualImportPage } from './pages/ManualImportPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ProblemLogPage } from './pages/ProblemLogPage';
import { SettingsPage } from './pages/SettingsPage';
import { SourcesPage } from './pages/SourcesPage';
import { AuthProvider, useAuth } from './store/auth';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        Loading workspace...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="explore" element={<ExplorePage />} />
            <Route path="clusters" element={<ClustersPage />} />
            <Route path="brain" element={<BrainPage />} />
            <Route path="brain/:id" element={<BriefDetailPage />} />
            <Route path="kill-log" element={<KillLogPage />} />
            <Route path="problem-log" element={<ProblemLogPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="sources" element={<SourcesPage />} />
            <Route path="import" element={<ManualImportPage />} />
            <Route path="golden-set" element={<GoldenSetPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
