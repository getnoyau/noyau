// SPDX-License-Identifier: AGPL-3.0-only
import { createRoot } from "react-dom/client";
import { PdfPreview } from "../apps/web/src/pdf-preview.jsx";

// Minimal two-page PDF; pdf.js rebuilds the missing xref table.
const page = (n) => `${n} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >> endobj\n`;
const source = `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >> endobj\n${page(3)}${page(4)}trailer << /Root 1 0 R >>\n%%EOF\n`;
const root = createRoot(document.getElementById("root"));
window.unmountPreview = () => root.unmount();
root.render(<PdfPreview blob={new Blob([source], { type: "application/pdf" })} name="demo.pdf" />);
