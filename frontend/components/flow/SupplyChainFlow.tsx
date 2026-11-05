"use client"

/**
 * The batch-tracking flowchart: manufacturers at the top, each tier of the
 * chain laid out below the one that supplied it.
 *
 * Everything the API returns is already in the browser — the endpoint builds
 * the whole tree in one response — so expanding a box reveals data rather
 * than fetching it. What is deliberate here is that it starts *closed*: a
 * real window across the state is a few thousand boxes, and opening them all
 * on arrival would give you a wall rather than a chart. You open the branch
 * you are investigating.
 *
 * Positions come from dagre, recomputed whenever the visible set changes.
 * That moves every box, so an expansion is followed by a compensating pan
 * which leaves the box you clicked exactly where it was on screen; without
 * it the chart appears to jump away from you each time you open a tier.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
} from "@xyflow/react"
import dagre from "dagre"
import { ChevronsDownUp, ChevronsUpDown, Maximize2 } from "lucide-react"
import {
  ENTITY_NODE_H,
  ENTITY_NODE_W,
  EntityNode,
  type EntityNodeData,
  type EntityNodeType,
} from "./EntityNode"
import type { FlowchartNode } from "@/types"

import "@xyflow/react/dist/style.css"

const nodeTypes = { entity: EntityNode }

const EDGE_CONFIRMED = "#94a3b8"
const EDGE_TRANSIT = "#f59e0b"

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

/**
 * Identity of a box in the chart.
 *
 * Not the firm's node_id: the same wholesaler legitimately appears under two
 * different manufacturers, and those are two boxes that open and close
 * independently. The path from the root is what makes them distinct.
 */
function childPath(parentPath: string, nodeId: string): string {
  return `${parentPath}/${nodeId}`
}

interface Graph {
  nodes: EntityNodeType[]
  edges: Edge[]
}

function buildGraph(
  roots: FlowchartNode[],
  expanded: Set<string>,
  selected: string | null,
): Graph {
  const nodes: EntityNodeType[] = []
  const edges: Edge[] = []

  const walk = (n: FlowchartNode, path: string, parentPath: string | null) => {
    nodes.push({
      id: path,
      type: "entity",
      position: { x: 0, y: 0 },
      draggable: false,
      data: {
        tradeName: n.trade_name,
        nodeType: n.node_type,
        ufid: n.ufid,
        district: n.district,
        state: n.state,
        dispatchedQty: n.dispatched_qty,
        inTransitQty: n.in_transit_qty,
        childCount: n.children.length,
        expanded: expanded.has(path),
        isRoot: parentPath === null,
        selected: selected === path,
      },
    })

    if (parentPath !== null) {
      // Nothing confirmed yet but something on the way: dash it, so a
      // shipment that has not been acknowledged never reads as delivered.
      const pending = n.dispatched_qty === 0 && n.in_transit_qty > 0
      const label = pending ? `${fmt(n.in_transit_qty)} in transit` : fmt(n.dispatched_qty)
      edges.push({
        id: `${parentPath}->${path}`,
        source: parentPath,
        target: path,
        type: "smoothstep",
        label,
        labelShowBg: true,
        labelBgPadding: [4, 2],
        labelBgBorderRadius: 3,
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.92 },
        labelStyle: {
          fontSize: 10,
          fill: pending ? "#b45309" : "#475569",
          fontWeight: 600,
        },
        style: {
          stroke: pending ? EDGE_TRANSIT : EDGE_CONFIRMED,
          strokeWidth: 1.4,
          strokeDasharray: pending ? "5 4" : undefined,
        },
      })
    }

    if (expanded.has(path)) {
      for (const c of n.children) walk(c, childPath(path, c.node_id), path)
    }
  }

  for (const r of roots) walk(r, r.node_id, null)
  return { nodes, edges }
}

/** Assign positions top-down. Mutates and returns the same nodes. */
function layout(graph: Graph): Graph {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: "TB", nodesep: 26, ranksep: 68, marginx: 24, marginy: 24 })

  for (const n of graph.nodes) {
    g.setNode(n.id, { width: ENTITY_NODE_W, height: ENTITY_NODE_H })
  }
  for (const e of graph.edges) g.setEdge(e.source, e.target)

  dagre.layout(g)

  for (const n of graph.nodes) {
    const p = g.node(n.id)
    // dagre centres nodes; React Flow positions by top-left corner.
    if (p) n.position = { x: p.x - ENTITY_NODE_W / 2, y: p.y - ENTITY_NODE_H / 2 }
  }
  return graph
}

/** Every path in the tree that has something under it. */
function allExpandablePaths(roots: FlowchartNode[]): Set<string> {
  const out = new Set<string>()
  const walk = (n: FlowchartNode, path: string) => {
    if (n.children.length) {
      out.add(path)
      for (const c of n.children) walk(c, childPath(path, c.node_id))
    }
  }
  for (const r of roots) walk(r, r.node_id)
  return out
}

interface Props {
  roots: FlowchartNode[]
  /**
   * Changing this remounts the chart, clearing what the user had open.
   * Pass the filters — expansion should survive a background refetch that
   * returns the same tree, and only reset when the question changes.
   */
  resetKey?: string
  height?: number
}

function FlowInner({ roots, height = 620 }: Omit<Props, "resetKey">) {
  const { fitView, getViewport, setViewport } = useReactFlow()
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<string | null>(null)

  /** The box whose on-screen position must survive the next re-layout. */
  const anchor = useRef<{ id: string; x: number; y: number } | null>(null)
  const prevPositions = useRef<Map<string, { x: number; y: number }>>(new Map())

  const onToggle = useCallback((path: string) => {
    const prev = prevPositions.current.get(path)
    if (prev) anchor.current = { id: path, x: prev.x, y: prev.y }
    setSelected(path)
    setExpanded((cur) => {
      const next = new Set(cur)
      if (next.has(path)) {
        // Closing a box closes everything under it, so reopening it does not
        // dump three tiers back onto the screen at once.
        for (const p of next) if (p === path || p.startsWith(path + "/")) next.delete(p)
      } else {
        next.add(path)
      }
      return next
    })
  }, [])

  const graph = useMemo(
    () => layout(buildGraph(roots, expanded, selected)),
    [roots, expanded, selected],
  )

  // Record where everything landed, and undo the shift under the clicked box.
  useEffect(() => {
    const positions = new Map<string, { x: number; y: number }>()
    for (const n of graph.nodes) positions.set(n.id, { ...n.position })

    const a = anchor.current
    if (a) {
      const now = positions.get(a.id)
      if (now) {
        const vp = getViewport()
        setViewport({
          x: vp.x - (now.x - a.x) * vp.zoom,
          y: vp.y - (now.y - a.y) * vp.zoom,
          zoom: vp.zoom,
        })
      }
      anchor.current = null
    }
    prevPositions.current = positions
  }, [graph, getViewport, setViewport])

  // Frame the roots on arrival and whenever the filters produce a new tree.
  useEffect(() => {
    const t = setTimeout(() => fitView({ padding: 0.18, duration: 260 }), 30)
    return () => clearTimeout(t)
  }, [roots, fitView])

  const expandable = useMemo(() => allExpandablePaths(roots), [roots])
  const allOpen = expanded.size >= expandable.size && expandable.size > 0

  return (
    <div className="relative rounded-lg border border-gray-200 bg-slate-50" style={{ height }}>
      <ReactFlow
        nodes={graph.nodes}
        edges={graph.edges}
        nodeTypes={nodeTypes}
        onNodeClick={(_, node) => {
          // A leaf has nothing to open; clicking it should do nothing at all
          // rather than select a box and leave the user wondering why.
          if ((node.data as EntityNodeData).childCount > 0) onToggle(node.id)
        }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        minZoom={0.15}
        maxZoom={1.6}
        fitView
        fitViewOptions={{ padding: 0.18 }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#cbd5e1" />
        <Controls showInteractive={false} position="bottom-right" />
        {/* A minimap earns its place once the chart runs off the screen. On a
            handful of boxes it is a large empty white rectangle parked over
            the canvas, telling you nothing you cannot already see. */}
        {graph.nodes.length > 12 && (
          <MiniMap
            pannable
            zoomable
            position="bottom-left"
            nodeStrokeWidth={2}
            className="!bg-white/80"
          />
        )}
      </ReactFlow>

      {/* ── Whole-chart controls ──────────────────────────────────────── */}
      <div className="absolute right-2 top-2 z-10 flex gap-1.5">
        <button
          type="button"
          onClick={() => {
            anchor.current = null
            setExpanded(allOpen ? new Set() : new Set(expandable))
          }}
          disabled={!expandable.size}
          className="flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-[11px] text-gray-600 shadow-sm hover:bg-gray-50 disabled:opacity-40"
        >
          {allOpen ? (
            <>
              <ChevronsDownUp className="h-3 w-3" /> Collapse all
            </>
          ) : (
            <>
              <ChevronsUpDown className="h-3 w-3" /> Expand all
            </>
          )}
        </button>
        <button
          type="button"
          onClick={() => fitView({ padding: 0.18, duration: 260 })}
          className="flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-[11px] text-gray-600 shadow-sm hover:bg-gray-50"
        >
          <Maximize2 className="h-3 w-3" /> Fit
        </button>
      </div>

      {/* ── Legend ────────────────────────────────────────────────────── */}
      <div className="absolute left-2 top-2 z-10 flex items-center gap-3 rounded-md border border-gray-200 bg-white/90 px-2 py-1 text-[10px] text-gray-500 shadow-sm">
        <span className="flex items-center gap-1">
          <svg width="18" height="4" aria-hidden="true">
            <line x1="0" y1="2" x2="18" y2="2" stroke={EDGE_CONFIRMED} strokeWidth="1.6" />
          </svg>
          delivered
        </span>
        <span className="flex items-center gap-1">
          <svg width="18" height="4" aria-hidden="true">
            <line
              x1="0" y1="2" x2="18" y2="2"
              stroke={EDGE_TRANSIT} strokeWidth="1.6" strokeDasharray="5 4"
            />
          </svg>
          in transit
        </span>
      </div>
    </div>
  )
}

export function SupplyChainFlow({ resetKey, ...rest }: Props) {
  return (
    <ReactFlowProvider>
      {/* Remounting is the reset: it clears expansion, the anchor and the
          remembered positions in one go, with no effect racing the render. */}
      <FlowInner key={resetKey ?? "flow"} {...rest} />
    </ReactFlowProvider>
  )
}
