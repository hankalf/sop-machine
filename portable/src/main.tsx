/**
 * The USB version's app bundle. Loaded by boot.js once the data folder and database are open.
 * Runs the server in the page (server/backend.ts) and the normal React client on top of it.
 */
import './polyfills';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from '../../client/src/App';
import { AuthProvider } from '../../client/src/auth';
import { ToastProvider } from '../../client/src/components/Toast';
import { portableHooks } from '../../client/src/portable';
import '../../client/src/index.css';
import { installDomUrlResolver } from './runtime/assetUrls';
import { bootState } from './runtime/bootState';
import { flush, installSaveGuards, onSaveStatus } from './runtime/dbStore';
import { installFetchShim } from './runtime/fetchShim';
import { loadFrame } from './runtime/frames';
import { handlePrintResponse } from './runtime/print';
import { startBackend } from './server/backend';

startBackend();
installFetchShim();
installDomUrlResolver();
installSaveGuards();
portableHooks.loadFrame = loadFrame;
portableHooks.handleDownload = handlePrintResponse;
portableHooks.onSaveStatus = onSaveStatus;
portableHooks.folderName = bootState().folderName;
portableHooks.saveNow = flush;
portableHooks.readOnly = bootState().readOnly;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: (count, err) => count < 1 && !(err as { status?: number }).status },
  },
});

document.getElementById('boot')?.remove();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <ToastProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ToastProvider>
      </HashRouter>
    </QueryClientProvider>
  </StrictMode>,
);
