import { Suspense } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/shared/ErrorBoundary.tsx';
import { registerGlobalErrorHandlers } from './core/errors.ts';
import '@fontsource-variable/public-sans';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/jetbrains-mono';
import './index.css';

registerGlobalErrorHandlers();

const root = createRoot(document.getElementById('root')!);
const render = () =>
  root.render(
    <ErrorBoundary>
      <Suspense fallback={null}>
        <App />
      </Suspense>
    </ErrorBoundary>,
  );
render();

// Only the isolated, API-free test bundle can reset a screen without fetching
// every chunk again. Fully unmount nested dialogs, effects and component state.
if (import.meta.env.MODE === 'test' && !import.meta.env.VITE_FASTAPI_BASE_URL) {
  window.addEventListener('precure:test-remount', () => {
    flushSync(() => root.render(null));
    flushSync(render);
  });
}
