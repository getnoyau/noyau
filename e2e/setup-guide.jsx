// SPDX-License-Identifier: AGPL-3.0-only
import React from 'react'; import {createRoot} from 'react-dom/client'; import SetupGuide from '../apps/web/src/setup-guide.jsx'; import '../apps/web/src/styles.css'; import '../apps/web/src/design/tokens.css';
import {createExposureDemo} from '../apps/web/src/demo/exposure-demo.js';
import {createSetupAccountsDemo} from '../apps/web/src/demo/setup-accounts-demo.js';
import '../apps/web/src/design/theme-neutral.css'; import '../apps/web/src/design/theme-light.css'; import '../apps/web/src/design/themes.css';
import { applyAppearance } from '../apps/web/src/appearance.js';
import { messageKeyOf, tr } from '../apps/web/src/i18n.js';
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
// ?login=network : the first login fails for lack of network (automatic retry, then failure).
const loginScenario = new URLSearchParams(location.search).get('login') || 'ok';
const accounts = createSetupAccountsDemo({scenario: () => loginScenario});
window.calls = []; window.closedCount = 0; window.newAgent = 0;
async function api(path, options = {}) {
  window.calls.push([path, options.method || 'GET', options.body ? JSON.parse(options.body) : null]);
  // ?status=hang : the machine never answers, until the test resets window.statusMode to 'ok'.
  if (path === '/api/setup/status') return window.statusMode === 'hang' ? new Promise(() => {}) : status;
  if (path === '/api/config/modules') { Object.assign(status.modules, JSON.parse(options.body).modules); return {modules: status.modules}; }
  if (path === '/api/setup') return {setup: JSON.parse(options.body)};
  // Demo errors are English, like the server's: translate them through their key as apps/web/src/app/api.js does.
  let exposureReply;
  try { exposureReply = exposure(options.method || 'GET', path, options.body ? JSON.parse(options.body) : {}); }
  catch (error) { const found = messageKeyOf(error.message); throw Object.assign(new Error(found ? tr(found.messageKey, found.params || {}) : error.message), {status: error.status}); }
  if (exposureReply !== undefined) return exposureReply;
  const accountsReply = accounts(options.method || 'GET', path, options.body ? JSON.parse(options.body) : {});
  if (accountsReply !== undefined) return accountsReply;
  if (/^\/api\/engine-registry\/[\w-]+\/install$/.test(path)) { window.registryInstalls = [...(window.registryInstalls || []), path]; return {changed: true}; }
  if (path === '/api/config') return {workspaceRoot: '/home/demo/projects'};
  if (path === '/api/noyau-home') return {relay: 'https://relay.getnoyau.com', paired: false, enabled: false, phase: 'unpaired', name: 'Maison'};
  if (path === '/api/noyau-home/pair') return {relay: 'https://relay.getnoyau.com', paired: false, phase: 'pairing', name: 'Maison', pairing: {code: 'K7QM-4XPA', approveUrl: 'https://relay.getnoyau.com/pair?code=K7QM-4XPA', fingerprint: '3F9A-1C22'}};
  throw new Error('inattendu');
}
createRoot(document.getElementById('root')).render(<SetupGuide api={api} onClose={() => window.closedCount++} onNewAgent={() => window.newAgent++} onNewProject={() => window.newProject = (window.newProject || 0) + 1} onOpenAdmin={(section) => { window.openedAdmin = section; }} />);
