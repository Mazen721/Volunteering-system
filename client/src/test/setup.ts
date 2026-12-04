import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

// Audit M4: the suite's intermittent failures were findBy* timeouts, never
// assertion failures. Testing Library's async utilities give up after
// 1000 ms by default, but pages render through React.lazy chunks whose
// dynamic imports compete for CPU with the parallel test workers on this
// 1.5-CPU box, so a healthy render can exceed 1 s of wall-clock. Raising
// the async wait ceiling to 5 s (still inside the 10 s testTimeout) makes
// findBy* wait for the render it was already asserting — no assertion is
// weakened: an element that never appears still fails the test.
configure({ asyncUtilTimeout: 5000 });

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.pushState({}, '', '/');
});
