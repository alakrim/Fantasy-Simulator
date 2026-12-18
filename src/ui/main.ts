// Browser / Capacitor entry point for the plain screens (`app/index.html` loads `./src/ui/main.js`).

import { SimulatorApp } from './app.ts';

function boot(): void {
  const root = document.getElementById('app');
  if (!root) throw new Error('Missing #app root element.');
  new SimulatorApp(root).mount();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
