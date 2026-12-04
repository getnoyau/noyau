// SPDX-License-Identifier: AGPL-3.0-only
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {TodoCommandMenu} from '../apps/web/src/todo-command-menu.jsx';
import '../apps/web/src/styles.css';
function Fixture(){const [correction,setCorrection]=useState(false);return <div className="todos-page"><div className="todo-hero-right todo-command-bar"><div className="todo-view-switcher"><button>Kanban</button><button>Classique</button><button>.MD</button></div><TodoCommandMenu sort={<div className="todo-sort-switcher"><button>Priorité</button><button>Récents</button></div>} tools={<><button className="todo-command-btn">Agenda</button><button className="todo-command-btn" role="switch" aria-checked={correction} onClick={()=>setCorrection(!correction)}>IA</button></>} folderActions={<button className="todo-command-btn">Dossier</button>}/></div></div>};
createRoot(document.getElementById('root')).render(<Fixture/>);
