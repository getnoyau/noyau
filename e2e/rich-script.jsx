// SPDX-License-Identifier: AGPL-3.0-only
import React from 'react'; import {createRoot} from 'react-dom/client'; import {RichScriptEditor} from '../src/rich-script.jsx'; import '../src/styles.css'; import '../src/projects-workspace.css';
window.saved = [];
createRoot(document.getElementById('root')).render(<div style={{padding: 20, '--module-accent': '#4ade80'}}><RichScriptEditor label="Script" title="Vidéo" value="<div>Intro</div>" onSave={(html) => window.saved.push(html)} /></div>);
