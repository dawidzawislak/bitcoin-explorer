import { toBlob, toJpeg, toPng, toSvg } from "html-to-image";
import { jsPDF } from "jspdf";

export type GraphImageFormat = "png" | "jpeg" | "svg" | "pdf";
export type GraphExportResult = { blob: Blob; mime: string };

function graphElement(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-testid="graph-canvas"] .react-flow');
  if (!element) throw new Error("The graph is not ready to export");
  return element;
}

function exportFilter(node: HTMLElement) {
  return !(
    node.classList?.contains("react-flow__controls") ||
    node.classList?.contains("react-flow__minimap") ||
    node.classList?.contains("react-flow__panel")
  );
}

export async function exportGraph(format: GraphImageFormat) {
  return exportGraphFromElement(format, graphElement());
}

export async function exportGraphFromElement(format: GraphImageFormat, element: HTMLElement): Promise<GraphExportResult> {
  const longestSide = Math.max(element.clientWidth, element.clientHeight);
  const pixelRatio = Math.max(2, Math.min(2400 / longestSide, 3));
  const options = {
    backgroundColor: format === "svg" ? "transparent" : "#0f172a",
    pixelRatio,
    filter: exportFilter,
  };

  if (format === "png") {
    const blob = await toBlob(element, options);
    if (!blob) throw new Error("Could not create PNG");
    return { blob, mime: "image/png" };
  }

  if (format === "jpeg") {
    const dataUrl = await toJpeg(element, { ...options, quality: 0.95 });
    const blob = await fetch(dataUrl).then((r) => r.blob());
    return { blob, mime: "image/jpeg" };
  }

  if (format === "svg") {
    const dataUrl = await toSvg(element, options);
    const blob = await fetch(dataUrl).then((r) => r.blob());
    return { blob, mime: "image/svg+xml" };
  }

  const dataUrl = await toPng(element, options);
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Could not prepare the graph for PDF export"));
    image.src = dataUrl;
  });

  const margin = 10;
  const maxWidth = 277;
  const maxHeight = 190;
  const ratio = Math.min(maxWidth / image.width, maxHeight / image.height);
  const width = image.width * ratio;
  const height = image.height * ratio;
  const landscape = width > height;
  const pdf = new jsPDF({
    orientation: landscape ? "landscape" : "portrait",
    unit: "mm",
    format: "a4",
  });
  pdf.addImage(dataUrl, "PNG", margin + (maxWidth - width) / 2, margin + (maxHeight - height) / 2, width, height);
  return { blob: pdf.output("blob"), mime: "application/pdf" };
}

export const captureGraphElement = exportGraphFromElement;
