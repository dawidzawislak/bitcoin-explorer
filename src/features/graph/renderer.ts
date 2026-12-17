import type { RenderGraph } from "./render-model";
import type { GraphExportResult, GraphImageFormat } from "../export/graph-image";

/**
 * Contract between the investigation UI and a graph rendering engine.
 * Implementations: React Flow (`react-flow/ReactFlowGraph`). A Cytoscape.js renderer
 * can be added by implementing the same props.
 */
export interface GraphRendererProps {
  graph: RenderGraph;
  onNodeClick(nodeId: string): void;
  onNodeContextMenu(nodeId: string, screen: { x: number; y: number }): void;
  onEdgeClick(edgeId: string): void;
  onPaneClick(): void;
  onNodesMoved(positions: Record<string, { x: number; y: number }>): void;
  /** Increment to request a fit-to-view. */
  fitViewToken: number;
  /** Fit the viewport to these nodes; a new `nonce` triggers it again. */
  focusNodes?: { ids: string[]; nonce: number } | null;
  onExportGraphReady?(exporter: (format: GraphImageFormat) => Promise<GraphExportResult>): void;
}
