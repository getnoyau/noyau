// SPDX-License-Identifier: AGPL-3.0-only
import React, {useState} from 'react';
import { createRoot } from 'react-dom/client';
import { WorkspaceNavigation } from '../apps/web/src/workspace-navigation.jsx';
const projects = [{id:'p1',name:'Atlas'},{id:'p2',name:'Orbit'}];
const sessions = [{id:'a1',name:'Marketing',projectId:'p1',project:{name:'Atlas'},agentStatus:{state:'working',label:'Travail'}},{id:'a2',name:'Design',projectId:'p2',project:{name:'Orbit'},agentStatus:{state:'waiting',label:'Attend réponse'}}];
function App(){const [active,setActive]=useState('a1');const [view,setView]=useState('dashboard');const [last,setLast]=useState('a1');return <><h1>Test navigation</h1><output>{active || view}</output>{view === "finances" && <input aria-label="Saisie budget" />}<WorkspaceNavigation projects={projects} sessions={sessions} activeId={active} lastAgentId={last} view={view} onAgent={(id)=>{setActive(id);setLast(id);}} onProject={(id)=>{setActive(null);setView(`project:${id}`);}} onView={(v)=>{setActive(null);setView(v);}} onCloseThread={()=>setActive(null)} /></>};
createRoot(document.getElementById('root')).render(<App />);
