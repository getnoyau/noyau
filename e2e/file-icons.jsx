// SPDX-License-Identifier: AGPL-3.0-only
import React from 'react'; import {createRoot} from 'react-dom/client'; import {FileTypeIcon} from '../src/file-type-icon.jsx'; import '../src/styles.css';
createRoot(document.getElementById('root')).render(<div className="project-files-list"><div className="project-file-item"><span className="project-file-icon"><FileTypeIcon extension=".png"/></span><span>photo.png</span></div><div className="project-file-item"><span className="project-file-icon"><FileTypeIcon directory/></span><span>Documents</span></div></div>);
