// SPDX-License-Identifier: AGPL-3.0-only
import React from 'react'; import {createRoot} from 'react-dom/client'; import {RichScriptEditor} from '../apps/web/src/rich-script.jsx'; import '../apps/web/src/styles.css'; import '../apps/web/src/projects-workspace.css';
window.saved = [];
createRoot(document.getElementById('root')).render(<div style={{padding: 20, '--module-accent': '#4ade80'}}><RichScriptEditor label="Script" title="Vidéo" value="<div>Intro</div>" onSave={(html) => window.saved.push(html)} /></div>);
