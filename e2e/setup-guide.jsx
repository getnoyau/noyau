// SPDX-License-Identifier: AGPL-3.0-only
import React from 'react'; import {createRoot} from 'react-dom/client'; import SetupGuide from '../src/setup-guide.jsx'; import '../src/styles.css'; import '../src/design/tokens.css';
import {createExposureDemo} from '../src/demo/exposure-demo.js';
import {createSetupAccountsDemo} from '../src/demo/setup-accounts-demo.js';
import '../src/design/theme-neutral.css'; import '../src/design/theme-light.css'; import '../src/design/themes.css';
import { applyAppearance } from '../src/appearance.js';
applyAppearance(new URLSearchParams(location.search).get('theme') || 'noyau', {});
const status = {
  setup: {completed: false}, modules: {projects: true, todos: true, calendar: false, groceries: false, budget: false},
  agents: [
    {id: 'claude', label: 'Claude Code', installed: true, signedIn: true, version: '2.1.0', install: 'curl -fsSL https://claude.ai/install.sh | bash', login: 'claude', docs: ''},
    {id: 'codex', label: 'Codex', installed: true, signedIn: false, version: '0.98.0', install: 'npm install -g @openai/codex', login: 'codex login', docs: ''},
  ],
  remote: {wireguard: {installed: false, interfaceUp: true}, tailscale: {installed: false, connected: false, name: null}, cloudflare: {installed: true, running: false}},
  lan: ['192.168.1.50'], port: 4242, securePort: 4243,
};
window.statusMode = new URLSearchParams(location.search).get('status') || 'ok';
const exposure = createExposureDemo();
// ?login=network : la première connexion échoue faute de réseau (nouvel essai automatique, puis échec).
const loginScenario = new URLSearchParams(location.search).get('login') || 'ok';
const accounts = createSetupAccountsDemo({scenario: () => loginScenario});
window.calls = []; window.closedCount = 0; window.newAgent = 0;
async function api(path, options = {}) {
  window.calls.push([path, options.method || 'GET', options.body ? JSON.parse(options.body) : null]);
  // ?status=hang : la machine ne répond jamais, jusqu'à ce que le test remette window.statusMode à 'ok'.
  if (path === '/api/setup/status') return window.statusMode === 'hang' ? new Promise(() => {}) : status;
  if (path === '/api/config/modules') { Object.assign(status.modules, JSON.parse(options.body).modules); return {modules: status.modules}; }
  if (path === '/api/setup') return {setup: JSON.parse(options.body)};
  const exposureReply = exposure(options.method || 'GET', path, options.body ? JSON.parse(options.body) : {});
  if (exposureReply !== undefined) return exposureReply;
  const accountsReply = accounts(options.method || 'GET', path, options.body ? JSON.parse(options.body) : {});
  if (accountsReply !== undefined) return accountsReply;
  if (path === '/api/config') return {workspaceRoot: '/home/demo/projects'};
  if (path === '/api/noyau-home') return {relay: 'https://relay.getnoyau.com', paired: false, enabled: false, phase: 'unpaired', name: 'Maison'};
  if (path === '/api/noyau-home/pair') return {relay: 'https://relay.getnoyau.com', paired: false, phase: 'pairing', name: 'Maison', pairing: {code: 'K7QM-4XPA', approveUrl: 'https://relay.getnoyau.com/pair?code=K7QM-4XPA', fingerprint: '3F9A-1C22'}};
  throw new Error('inattendu');
}
createRoot(document.getElementById('root')).render(<SetupGuide api={api} onClose={() => window.closedCount++} onNewAgent={() => window.newAgent++} onNewProject={() => window.newProject = (window.newProject || 0) + 1} onOpenAdmin={(section) => { window.openedAdmin = section; }} />);
