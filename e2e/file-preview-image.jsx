// SPDX-License-Identifier: AGPL-3.0-only
import { createRoot } from "react-dom/client";
import { ProjectFilePreviewModal } from "../apps/web/src/project-file-preview.jsx";

const file = { name: new URLSearchParams(location.search).get("name") || "capture-haute.png", extension: ".png", size: 216800 };
createRoot(document.getElementById("root")).render(<ProjectFilePreviewModal file={file} files={[file]} project={{ id: "p1" }} onClose={() => {}} />);
