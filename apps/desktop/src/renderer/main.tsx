import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { ResourceDetailProvider } from './features/ai/ResourceDetail';
import { queryClient } from './lib/queryClient';
import { router } from './router';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        {/* 资源详情侧栏挂在应用根：态势/研判/研究共用同一个证据详情抽屉，
            避免每个空间各造一套。 */}
        <ResourceDetailProvider>
          <RouterProvider router={router} />
        </ResourceDetailProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  </React.StrictMode>,
);
