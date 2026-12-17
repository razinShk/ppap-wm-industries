import { ClerkProvider } from '@clerk/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { AuthShell } from './components/AuthShell';

const PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {PUBLISHABLE_KEY ? (
      <ClerkProvider publishableKey={PUBLISHABLE_KEY} afterSignOutUrl="./">
        <AuthShell />
      </ClerkProvider>
    ) : (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-md rounded-xl border border-rose-200 bg-white p-6 shadow-sm">
          <h1 className="text-base font-bold text-slate-900">Missing Clerk Publishable Key</h1>
          <p className="mt-2 text-sm text-slate-600">
            Set <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">VITE_CLERK_PUBLISHABLE_KEY</code> in{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">ppap-app/.env</code> (or run{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">npx -y clerk@latest env pull</code>) and restart Vite.
          </p>
        </div>
      </div>
    )}
  </StrictMode>
);
