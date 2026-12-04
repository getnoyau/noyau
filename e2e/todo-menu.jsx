// SPDX-License-Identifier: AGPL-3.0-only
import React from 'react';import {createRoot} from 'react-dom/client';import {TodoCardMenu} from '../apps/web/src/todo-card-menu.jsx';import '../apps/web/src/styles.css';
createRoot(document.getElementById('root')).render(<div style={{height:100,overflow:'auto',marginTop:500}}><div style={{height:400}}><TodoCardMenu><button onClick={()=>window.menuClicked=true}>Déplacer</button><button>Supprimer</button></TodoCardMenu></div></div>);
