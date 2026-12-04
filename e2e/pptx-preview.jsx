// SPDX-License-Identifier: AGPL-3.0-only
import { createRoot } from "react-dom/client";
import { PptxPreview } from "../apps/web/src/pptx-preview.jsx";

// One slide with a column chart: pptx-preview draws it with echarts.
const root = createRoot(document.getElementById("root"));
window.unmountPreview = () => root.unmount();
fetch("/e2e/pptx-chart.pptx").then((response) => response.blob()).then((blob) => root.render(<PptxPreview blob={blob} name="ventes.pptx" />));
