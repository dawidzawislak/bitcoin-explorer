"use client";

import "@xyflow/react/dist/style.css";
import {
  Background,
  Controls,
  type Edge,
  getViewportForBounds,
  MarkerType,
  MiniMap,
  type NodeChangeset,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { captureGraphElement, type GraphImageFormat, type GraphExportResult } from "../../export/graph-image";
import { btc } from "@/lib/format";
import type { GraphRendererProps } from "../renderer";
import type { RenderGraph } from "../render-model";
import { type AddressFlowNode, nodeTypes, type TxFlowNode } from "./nodes";

type FlowNode = AddressFlowNode | TxFlowNode;

function toFlowNodes(graph: RenderGraph): FlowNode[] {
  return graph.nodes.map(
    (n) =>
      ({
        id: n.id,
        type: n.data.kind,
        position: n.position,
        selected: n.selected,
        data: { ...n.data, highlighted: n.highlighted, dimmed: n.dimmed },
      }) as FlowNode,
  );
}

function toFlowEdges(graph: RenderGraph): Edge[] {
  return graph.edges.map((e) => {
    const color = e.highlighted ? "#fbbf24" : e.kind === "input" ? "#f87171" : e.kind === "output" ? "#4ade80" : "#94a3b8";
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      selected: e.selected,
      animated: e.mempool,
      label: e.valueSats === null ? "value unknown" : btc(e.valueSats),
      labelStyle: { fill: "#cbd5e1", fontSize: 10 },
      labelBgStyle: { fill: "#0f172a", fillOpacity: 0.85 },
      style: { stroke: color, strokeWidth: e.selected || e.highlighted ? 2.5 : 1.4, strokeDasharray: e.kind === "projected" ? "6 4" : undefined },
      markerEnd: { type: MarkerType.ArrowClosed, color },
      markerStart: e.bidirectional ? { type: MarkerType.ArrowClosed, color } : undefined,
    };
  });
}

function Inner({ graph, onNodeClick, onNodeContextMenu, onEdgeClick, onPaneClick, onNodesMoved, fitViewToken, focusNodes, onExportGraphReady }: GraphRendererProps) {
  const [nodes, setNodes] = useState<FlowNode[]>(() => toFlowNodes(graph));
  const [syncedGraph, setSyncedGraph] = useState(graph);
  const edges = useMemo(() => toFlowEdges(graph), [graph]);
  const { fitView, getNodes, getNodesBounds, getViewport, setViewport } = useReactFlow();

  // The render graph is the source of truth; local node state only buffers drag interactions.
  // Re-sync during render when a new graph arrives (avoids an extra effect-driven render).
  if (syncedGraph !== graph) {
    setSyncedGraph(graph);
    setNodes(toFlowNodes(graph));
  }
  useEffect(() => {
    if (fitViewToken > 0) void fitView({ padding: 0.2, duration: 300, maxZoom: 1.1 });
  }, [fitViewToken, fitView]);

  useEffect(() => {
    if (!focusNodes?.ids.length) return;
    // Defer one frame so nodes added in the same update are measured first.
    const id = requestAnimationFrame(() => void fitView({ nodes: focusNodes.ids.map((n) => ({ id: n })), padding: 0.3, duration: 400, maxZoom: 1.1 }));
    return () => cancelAnimationFrame(id);
  }, [focusNodes, fitView]);

  useEffect(() => {
    if (!onExportGraphReady) return;
    const exporter = async (format: GraphImageFormat): Promise<GraphExportResult> => {
      const graphNodes = getNodes();
      if (graphNodes.length === 0) throw new Error("The graph has no nodes to export");

      const element = document.querySelector<HTMLElement>('[data-testid="graph-canvas"] .react-flow');
      if (!element) throw new Error("The graph is not ready to export");

      const originalViewport = getViewport();
      const bounds = getNodesBounds(graphNodes);
      const exportViewport = getViewportForBounds(
        bounds,
        element.clientWidth,
        element.clientHeight,
        0.1,
        2,
        80,
      );

      try {
        await setViewport(exportViewport);
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        return await captureGraphElement(format, element);
      } finally {
        await setViewport(originalViewport);
      }
    };

    onExportGraphReady(exporter);
  }, [getNodes, getNodesBounds, getViewport, onExportGraphReady, setViewport]);

  const onNodesChange = useCallback((changes: NodeChangeset<FlowNode>) => setNodes((ns) => changes.applyTo(ns)), []);

  return (
    <ReactFlow<FlowNode, Edge>
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onNodeClick={(_, n) => onNodeClick(n.id)}
      onNodeContextMenu={(ev, n) => {
        ev.preventDefault();
        onNodeContextMenu(n.id, { x: ev.clientX, y: ev.clientY });
      }}
      onEdgeClick={(_, e) => onEdgeClick(e.id)}
      onPaneClick={() => onPaneClick()}
      onNodeDragStop={(_, __, dragged) => onNodesMoved(Object.fromEntries(dragged.map((n) => [n.id, n.position])))}
      nodesConnectable={false}
      forceColorMode="dark"
      minZoom={0.1}
      fitView
      fitViewOptions={{ maxZoom: 1.1 }}
    >
      <Background gap={24} size={1} />
      <Controls position="bottom-right" />
      <MiniMap pannable zoomable position="top-right" nodeColor={(n) => ((n.data as { color?: string }).color ?? "#475569")} />
    </ReactFlow>
  );
}

export function ReactFlowGraph(props: GraphRendererProps) {
  return (
    <ReactFlowProvider>
      <Inner {...props} />
    </ReactFlowProvider>
  );
}
