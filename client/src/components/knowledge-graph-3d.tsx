import { useRef, useMemo, useState, useEffect, useCallback, type MouseEvent } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { RotateCcw, Info, Search, X, Focus, Expand, Flame, Maximize2, ChevronDown, ChevronUp, GitBranch, Compass } from "lucide-react";
import { Link } from "wouter";
import { courseUrl } from "@shared/urls";
import ForceGraph3D from "react-force-graph-3d";
import * as THREE from "three";
import { AiChat } from "@/components/ai-chat";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

interface GraphNode {
  id: number;
  title: string;
  category?: string;
  color: string;
  x: number;
  y: number;
  z: number;
  mastery: number;
  status: "mastered" | "learning" | "discovered" | "unexplored";
  lastAccessedAt?: string | null;
}

interface GraphEdge {
  from: number;
  to: number;
  strength: number;
}

// Metadata for the three semantic axes. Colors match the legend; each pole also
// uses a DISTINCT shape (cube / cone / octahedron) so colorblind users can tell
// the axes apart without relying on color alone.
const AXIS_META: Record<
  "x" | "y" | "z",
  { color: number; hex: string; label: string; desc: string }
> = {
  x: {
    color: 0x22d3ee,
    hex: "#22d3ee",
    label: "Applied ↔ Theoretical",
    desc: "How you engage the topic: hands-on building and application vs. understanding underlying principles and theory.",
  },
  y: {
    color: 0x34d399,
    hex: "#34d399",
    label: "Natural ↔ Synthetic",
    desc: "What the topic is about: the natural/physical world vs. human-made and synthetic systems (software, tools, language).",
  },
  z: {
    color: 0xfbbf24,
    hex: "#fbbf24",
    label: "Micro ↔ Macro",
    desc: "The scale of the topic: subatomic and microscopic vs. planetary, cosmic, and systemic.",
  },
};

interface AxisInfo {
  key: "x" | "y" | "z";
  label: string;
  desc: string;
  hex: string;
  end?: "positive" | "negative";
  poleLabel?: string;
}

function describeNodeAxisPosition(
  node: Pick<GraphNode, "x" | "y" | "z">,
  axes?: { x: string; y: string; z: string },
): string {
  const pickTerm = (val: number, label: string) => {
    const parts = label.split(/↔|<->/).map((s) => s.trim());
    if (parts.length < 2) return label;
    // Matches the 3D pole markers: positive end = left term, negative end = right term
    return val >= 0 ? parts[0] : parts[1];
  };
  const xLabel = axes?.x || AXIS_META.x.label;
  const yLabel = axes?.y || AXIS_META.y.label;
  const zLabel = axes?.z || AXIS_META.z.label;
  return [pickTerm(node.x, xLabel), pickTerm(node.y, yLabel), pickTerm(node.z, zLabel)].join(" · ");
}

export function KnowledgeGraph3D() {
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<any>();
  const axisGroupRef = useRef<THREE.Group | null>(null);
  const axisHitRef = useRef<THREE.Mesh[]>([]);
  const [containerSize, setContainerSize] = useState({ width: 800, height: 600 });
  const [hoveredNode, setHoveredNode] = useState<GraphNode | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [centeredNode, setCenteredNode] = useState<GraphNode | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [showAxesPanel, setShowAxesPanel] = useState(true);
  const [timeRange, setTimeRange] = useState([365]);
  const [viewFilter, setViewFilter] = useState<"all" | "my_web" | "mastered">("all");
  const [showSynthesis, setShowSynthesis] = useState(false);
  const [synthesisTopicsStr, setSynthesisTopicsStr] = useState("");
  const [selectedAxis, setSelectedAxis] = useState<AxisInfo | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Narrow-viewport fallback: react-force-graph-3d is WebGL + pointer-event
  // driven and is unusable on touch. Below 768px we render a touch-friendly
  // 2D scrollable list instead (roadmap B).
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        setContainerSize({
          width: containerRef.current.clientWidth,
          height: containerRef.current.clientHeight,
        });
      }
    };
    updateSize();
    const resizeObserver = new ResizeObserver(updateSize);
    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }
    return () => resizeObserver.disconnect();
  }, []);

  const { data: graphData } = useQuery<{
    nodes: GraphNode[];
    edges: GraphEdge[];
    stats: { total: number; mastered: number; learning: number };
    axes?: { x: string; y: string; z: string };
  }>({
    queryKey: ["/api/knowledge-graph"],
  });

  const sampleNodes: GraphNode[] = useMemo(() => [
    { id: 1, title: "Machine Learning", category: "AI", color: "#8b5cf6", x: 60, y: -40, z: 0, mastery: 75, status: "learning" as const },
    { id: 2, title: "Neural Networks", category: "AI", color: "#8b5cf6", x: 50, y: -30, z: 10, mastery: 60, status: "learning" as const },
    { id: 9, title: "Deep Learning", category: "AI", color: "#8b5cf6", x: 55, y: -35, z: -5, mastery: 30, status: "discovered" as const },
    { id: 7, title: "Computer Vision", category: "AI", color: "#8b5cf6", x: 45, y: -45, z: 15, mastery: 40, status: "discovered" as const },
    { id: 3, title: "Linear Algebra", category: "Math", color: "#3b82f6", x: -40, y: 50, z: 20, mastery: 85, status: "mastered" as const },
    { id: 4, title: "Calculus", category: "Math", color: "#3b82f6", x: -50, y: 55, z: 15, mastery: 90, status: "mastered" as const },
    { id: 5, title: "Python", category: "CS", color: "#22c55e", x: 30, y: -50, z: -10, mastery: 95, status: "mastered" as const },
    { id: 6, title: "Data Structures", category: "CS", color: "#22c55e", x: 25, y: -55, z: -15, mastery: 70, status: "learning" as const },
    { id: 11, title: "Quantum Mechanics", category: "Physics", color: "#eab308", x: -60, y: -20, z: -30, mastery: 0, status: "unexplored" as const },
    { id: 24, title: "General Chemistry", category: "Chemistry", color: "#14b8a6", x: -55, y: -25, z: -35, mastery: 35, status: "learning" as const },
  ], []);

  const sampleEdges: GraphEdge[] = useMemo(() => [
    { from: 1, to: 2, strength: 8 },
    { from: 1, to: 3, strength: 6 },
    { from: 3, to: 4, strength: 8 },
    { from: 5, to: 1, strength: 6 },
    { from: 5, to: 6, strength: 7 },
  ], []);

  const allNodes = graphData?.nodes || sampleNodes;
  const allEdges = graphData?.edges || sampleEdges;
  const stats = graphData?.stats || { total: 10, mastered: 2, learning: 4 };

  const filterCounts = useMemo(() => {
    let myWeb = 0;
    let mastered = 0;
    for (const n of allNodes) {
      if (n.status !== "unexplored" || n.mastery > 0) myWeb++;
      if (n.status === "mastered" || n.mastery >= 80) mastered++;
    }
    return { all: allNodes.length, my_web: myWeb, mastered };
  }, [allNodes]);

  const selectedNeighbors = useMemo(() => {
    if (!selectedNode) return [];
    const nodeById = new Map(allNodes.map((n) => [n.id, n]));
    const neighbors: { node: GraphNode; strength: number }[] = [];
    const seen = new Set<number>([selectedNode.id]);
    for (const e of allEdges) {
      let otherId: number | null = null;
      if (e.from === selectedNode.id) otherId = e.to;
      else if (e.to === selectedNode.id) otherId = e.from;
      if (otherId != null && !seen.has(otherId)) {
        const other = nodeById.get(otherId);
        if (other) {
          seen.add(otherId);
          neighbors.push({ node: other, strength: e.strength || 1 });
        }
      }
    }
    return neighbors.sort((a, b) => b.strength - a.strength).slice(0, 6);
  }, [selectedNode, allNodes, allEdges]);

  const { forceNodes, forceEdges } = useMemo(() => {
    let filteredNodes = allNodes;
    let filteredEdges = allEdges;

    if (viewFilter === "my_web") {
      filteredNodes = filteredNodes.filter((n) => n.status !== "unexplored" || n.mastery > 0);
    } else if (viewFilter === "mastered") {
      filteredNodes = filteredNodes.filter((n) => n.status === "mastered" || n.mastery >= 80);
    }

    if (timeRange[0] < 365) {
      const cutoff = Date.now() - timeRange[0] * 24 * 60 * 60 * 1000;
      const byTime = filteredNodes.filter((n) => {
        if (!n.lastAccessedAt) return n.status !== "unexplored";
        return new Date(n.lastAccessedAt).getTime() >= cutoff;
      });
      if (byTime.length > 0) filteredNodes = byTime;
    }

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filteredNodes = filteredNodes.filter(n => 
        n.title.toLowerCase().includes(query) || 
        n.category?.toLowerCase().includes(query)
      );
    }

    const activeIds = new Set(filteredNodes.map((n) => n.id));
    filteredEdges = allEdges.filter((e) => activeIds.has(e.from) && activeIds.has(e.to));

    if (centeredNode) {
      // Show 2 degrees of connections
      const connected = new Set<number>([centeredNode.id]);
      let frontier = new Set<number>([centeredNode.id]);
      
      for (let i = 0; i < 2; i++) {
        const newFrontier = new Set<number>();
        allEdges.forEach(edge => {
          if (frontier.has(edge.from)) { newFrontier.add(edge.to); connected.add(edge.to); }
          if (frontier.has(edge.to)) { newFrontier.add(edge.from); connected.add(edge.from); }
        });
        frontier = newFrontier;
      }
      filteredNodes = allNodes.filter(n => connected.has(n.id));
      filteredEdges = allEdges.filter(e => connected.has(e.from) && connected.has(e.to));
    }

    // Map to ForceGraph3D exact format. Pin nodes to their PCA coordinates via
    // fx/fy/fz so the layout stays relationally indexed (not force-scattered).
    const nodes = filteredNodes.map(n => ({ ...n, val: 1, fx: n.x, fy: n.y, fz: n.z }));
    const links = filteredEdges.map(e => ({ source: e.from, target: e.to, strength: e.strength }));

    return { forceNodes: nodes, forceEdges: links };
  }, [allNodes, allEdges, searchQuery, centeredNode, viewFilter, timeRange]);

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const query = searchQuery.toLowerCase();
    return allNodes.filter(n => 
      n.title.toLowerCase().includes(query) || 
      n.category?.toLowerCase().includes(query)
    ).slice(0, 8);
  }, [allNodes, searchQuery]);

  // Set camera to orbit
  useEffect(() => {
    if (graphRef.current) {
      graphRef.current.d3Force('charge').strength(-150);
    }
  }, [forceNodes]);

  // Draw the three semantic-axis reference lines directly in the three.js scene
  // so the relational frame described by the legend is actually visible. Nodes
  // are pinned to these same axes (fx/fy/fz), so the lines cross at the cloud's
  // origin. Each axis carries its distinct shape (cube / cone / octahedron) at
  // BOTH ends — a smaller marker on the left-term end (e.g. "Applied") and a
  // larger one on the right-term end (e.g. "Theoretical") — and each end has an
  // invisible hit-area that opens the axis definition on click.
  useEffect(() => {
    if (isMobile) return;
    const fg = graphRef.current;
    if (!fg) return;
    const scene = fg.scene();
    if (!scene) return;

    // Remove any previous axis group (and dispose its GPU resources).
    if (axisGroupRef.current) {
      scene.remove(axisGroupRef.current);
      axisGroupRef.current.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | undefined;
        if (mat) mat.dispose();
      });
      axisGroupRef.current = null;
    }
    axisHitRef.current = [];

    if (!allNodes.length) return;

    // Span the FULL cloud (allNodes), not the filtered subset — the axes define
    // the stable frame, independent of search/centering.
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const n of allNodes) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
      if (n.z < minZ) minZ = n.z;
      if (n.z > maxZ) maxZ = n.z;
    }
    minX = Math.min(minX, 0); maxX = Math.max(maxX, 0);
    minY = Math.min(minY, 0); maxY = Math.max(maxY, 0);
    minZ = Math.min(minZ, 0); maxZ = Math.max(maxZ, 0);
    const padX = (maxX - minX) * 0.1 || 20;
    const padY = (maxY - minY) * 0.1 || 20;
    const padZ = (maxZ - minZ) * 0.1 || 20;

    const group = new THREE.Group();

    const axes: {
      key: "x" | "y" | "z";
      from: [number, number, number];
      to: [number, number, number];
    }[] = [
      { key: "x", from: [minX - padX, 0, 0], to: [maxX + padX, 0, 0] },
      { key: "y", from: [0, minY - padY, 0], to: [0, maxY + padY, 0] },
      { key: "z", from: [0, 0, minZ - padZ], to: [0, 0, maxZ + padZ] },
    ];

    for (const ax of axes) {
      const meta = AXIS_META[ax.key];

      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ax.from[0], ax.from[1], ax.from[2]),
        new THREE.Vector3(ax.to[0], ax.to[1], ax.to[2]),
      ]);
      const lineMat = new THREE.LineBasicMaterial({ color: meta.color, transparent: true, opacity: 0.55 });
      group.add(new THREE.Line(lineGeo, lineMat));

      // Distinct pole shape per axis (cube / cone / octahedron) so colorblind
      // users can tell the three axes apart without relying on color. Placed at
      // BOTH ends: smaller on the left-term end ("Applied"), larger on the
      // right-term end ("Theoretical").
      const [leftTerm, rightTerm] = meta.label.split("↔").map((s) => s.trim());
      const makeShape = () =>
        ax.key === "x"
          ? new THREE.BoxGeometry(9, 9, 9)
          : ax.key === "y"
          ? new THREE.ConeGeometry(6, 13, 5)
          : new THREE.OctahedronGeometry(7);
      const label = graphData?.axes?.[ax.key] || meta.label;

      const poles: {
        pos: [number, number, number];
        scale: number;
        end: "positive" | "negative";
        poleLabel: string;
      }[] = [
        { pos: ax.from, scale: 1.0, end: "negative", poleLabel: rightTerm }, // larger (right term)
        { pos: ax.to, scale: 0.6, end: "positive", poleLabel: leftTerm },    // smaller (left term)
      ];

      for (const p of poles) {
        const shapeGeo = makeShape();
        const shapeMat = new THREE.MeshBasicMaterial({ color: meta.color, transparent: true, opacity: 0.9 });
        const marker = new THREE.Mesh(shapeGeo, shapeMat);
        marker.scale.setScalar(p.scale);
        marker.position.set(p.pos[0], p.pos[1], p.pos[2]);

        // Orient the cone (Y axis only) so its apex points OUTWARD, away from
        // the map's center, on both ends (cube/octahedron are symmetric).
        if (ax.key === "y") {
          const outward = new THREE.Vector3(p.pos[0], p.pos[1], p.pos[2]).normalize();
          marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), outward);
        }
        group.add(marker);

        // Invisible hit-area so either end is easy to click; carries the axis
        // definition + which end was clicked.
        const hitGeo = new THREE.SphereGeometry(16, 12, 12);
        const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
        const hit = new THREE.Mesh(hitGeo, hitMat);
        hit.position.set(p.pos[0], p.pos[1], p.pos[2]);
        hit.userData = {
          type: "axis",
          key: ax.key,
          label,
          desc: meta.desc,
          hex: meta.hex,
          end: p.end,
          poleLabel: p.poleLabel,
        };
        group.add(hit);
        axisHitRef.current.push(hit);
      }
    }

    // Origin marker — the center where the three axes intersect.
    const originGeo = new THREE.SphereGeometry(4, 16, 16);
    const originMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.6 });
    const origin = new THREE.Mesh(originGeo, originMat);
    group.add(origin);

    scene.add(group);
    axisGroupRef.current = group;
  }, [allNodes, isMobile, graphData?.axes]);

  // Raycast a click against the invisible axis pole hit-areas; if one is hit,
  // open a details card with that axis's definition (colorblind-friendly).
  const handleAxisClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    const fg = graphRef.current;
    if (!fg || axisHitRef.current.length === 0) return;
    const scene = fg.scene();
    const camera = fg.camera();
    if (!scene || !camera) return;

    scene.updateMatrixWorld(true);

    const rect = event.currentTarget.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(axisHitRef.current, false);
    if (hits.length > 0) {
      const ud = hits[0].object.userData as {
        type?: string;
        key?: AxisInfo["key"];
        label?: string;
        desc?: string;
        hex?: string;
        end?: AxisInfo["end"];
        poleLabel?: string;
      };
      if (ud?.type === "axis" && ud.key && ud.label && ud.desc && ud.hex) {
        setSelectedNode(null);
        setSelectedAxis({
          key: ud.key,
          label: ud.label,
          desc: ud.desc,
          hex: ud.hex,
          end: ud.end,
          poleLabel: ud.poleLabel,
        });
      }
    }
  }, []);

  const getNodeColor = (status: string) => {
    if (status === "mastered") return "#fbbf24"; // Gold
    if (status === "learning") return "#3b82f6"; // Neon Blue
    if (status === "discovered") return "#f59e0b"; // Amber
    return "#334155"; // Slate
  };

  const getNodeSize = (mastery: number, status: string) => {
    const baseSize = status === "unexplored" ? 4 : 6;
    return baseSize + (mastery / 100) * 8;
  };

  const handleNodeClick = useCallback((node: any) => {
    if (!node) return;
    setSelectedAxis(null);
    setCenteredNode(node as GraphNode);
    setSelectedNode(node as GraphNode);
    setSearchQuery("");
    setShowSearch(false);

    // Animate camera to node (guarded against origin (0,0,0) divide-by-zero / NaN)
    const nx = Number(node.x) || 0;
    const ny = Number(node.y) || 0;
    const nz = Number(node.z) || 0;
    const distance = 100;
    const hyp = Math.hypot(nx, ny, nz);
    const camPos =
      hyp > 1e-3
        ? {
            x: nx * (1 + distance / hyp),
            y: ny * (1 + distance / hyp),
            z: nz * (1 + distance / hyp),
          }
        : { x: nx, y: ny, z: nz + distance };

    if (graphRef.current) {
      graphRef.current.cameraPosition(camPos, { x: nx, y: ny, z: nz }, 1400);
    }
  }, []);

  const handleReset = useCallback(() => {
    setCenteredNode(null);
    setSelectedNode(null);
    setSelectedAxis(null);
    setSearchQuery("");
    if (graphRef.current) {
      graphRef.current.cameraPosition({ x: 0, y: 0, z: 300 }, { x: 0, y: 0, z: 0 }, 1400);
    }
  }, []);

  const handleZoomToFit = useCallback(() => {
    if (graphRef.current && typeof graphRef.current.zoomToFit === "function") {
      graphRef.current.zoomToFit(700, 48);
    } else {
      handleReset();
    }
  }, [handleReset]);

  // Keyboard shortcuts: "/" opens topic search, "Escape" clears focus/selection
  useEffect(() => {
    if (isMobile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (e.key === "/" && !inEditable) {
        e.preventDefault();
        setShowSearch(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 40);
      } else if (e.key === "Escape") {
        if (showSearch) {
          setShowSearch(false);
          setSearchQuery("");
        } else if (selectedNode || centeredNode || selectedAxis) {
          handleReset();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMobile, showSearch, selectedNode, centeredNode, selectedAxis, handleReset]);

  const handleSynthesisQuest = () => {
    const mastered = allNodes.filter(n => n.status === "mastered");
    if (mastered.length >= 2) {
      const shuffled = [...mastered].sort(() => 0.5 - Math.random());
      setSynthesisTopicsStr(`${shuffled[0].title} & ${shuffled[1].title}`);
      setShowSynthesis(true);
    }
  };

  if (isMobile) {
    return <MobileKnowledgeList nodes={allNodes} axes={graphData?.axes} />;
  }

  return (
    <div className="h-screen w-full relative bg-[#0f172a] overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-b from-primary/5 via-transparent to-transparent pointer-events-none" />
      
      <div className="absolute top-4 left-4 md:left-20 z-10 flex flex-col gap-2 md:gap-3 max-w-[230px] md:max-w-xs">
        <Card className="p-3 md:p-3.5 bg-background/85 backdrop-blur-lg border-border">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm md:text-base font-semibold text-white leading-tight">Knowledge Map</h2>
              <p className="text-[11px] text-muted-foreground">
                Showing {forceNodes.length} of {allNodes.length} topics
              </p>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                title="Search topics (press /)"
                onClick={() => {
                  setShowSearch((prev) => {
                    const next = !prev;
                    if (next) window.setTimeout(() => searchInputRef.current?.focus(), 40);
                    return next;
                  });
                }}
              >
                <Search className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <AnimatePresence>
            {showSearch && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden"
              >
                <div className="relative mt-2.5 mb-2">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    ref={searchInputRef}
                    placeholder="Search topics… (Esc to close)"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9 pr-8 h-9 text-xs"
                  />
                  {searchQuery && (
                    <button
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-white"
                      onClick={() => setSearchQuery("")}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {searchResults.length > 0 && (
                  <div className="space-y-1 max-h-48 overflow-y-auto">
                    {searchResults.map(node => (
                      <button
                        key={node.id}
                        onClick={() => handleNodeClick(node)}
                        className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-muted/50 flex items-center gap-2"
                      >
                        <div
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: getNodeColor(node.status) }}
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium text-white truncate">{node.title}</p>
                          <p className="text-[10px] text-muted-foreground truncate">{node.category}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </Card>

        {/* Collapsible Knowledge Axes & Status Legend */}
        <Card className="p-3 bg-background/85 backdrop-blur-lg">
          <button
            type="button"
            onClick={() => setShowAxesPanel((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-left"
          >
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
              <Info className="h-3.5 w-3.5 text-primary" />
              Axes &amp; Legend
            </span>
            {showAxesPanel ? (
              <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            )}
          </button>

          {showAxesPanel && (
            <div className="mt-2 space-y-2.5">
              {/* Status color legend */}
              <div className="grid grid-cols-2 gap-1.5 text-[11px] pb-2 border-b border-border/60">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#fbbf24] shrink-0" />
                  Mastered
                </span>
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#3b82f6] shrink-0" />
                  Learning
                </span>
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#f59e0b] shrink-0" />
                  Discovered
                </span>
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#334155] border border-slate-500 shrink-0" />
                  Unexplored
                </span>
              </div>

              {graphData?.axes && (
                <div className="space-y-1 text-[11px] leading-tight">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <p className="cursor-help"><span className="text-cyan-400 font-medium">X:</span> {graphData.axes.x}</p>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="max-w-[240px]">
                      How you engage the topic: hands-on building and application
                      vs. understanding underlying principles and theory.
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <p className="cursor-help"><span className="text-emerald-400 font-medium">Y:</span> {graphData.axes.y}</p>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="max-w-[240px]">
                      What the topic is about: the natural/physical world vs.
                      human-made and synthetic systems (software, tools, language).
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <p className="cursor-help"><span className="text-amber-400 font-medium">Z:</span> {graphData.axes.z}</p>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="max-w-[240px]">
                      The scale of the topic: subatomic and microscopic vs.
                      planetary, cosmic, and systemic.
                    </TooltipContent>
                  </Tooltip>
                  <p className="text-[10px] text-muted-foreground/75 pt-1 leading-snug">
                    Click any axis marker for details · Press <kbd className="px-1 py-0.5 rounded bg-muted text-[9px]">/</kbd> to search, <kbd className="px-1 py-0.5 rounded bg-muted text-[9px]">Esc</kbd> to reset.
                  </p>
                </div>
              )}
            </div>
          )}
        </Card>

        {stats.mastered >= 2 && (
          <motion.div initial={{opacity: 0, scale: 0.9}} animate={{opacity: 1, scale: 1}}>
            <Button onClick={handleSynthesisQuest} className="w-full bg-orange-600 hover:bg-orange-500 text-white font-bold gap-2 relative overflow-hidden group shadow-[0_0_15px_rgba(234,88,12,0.5)] border border-orange-400/50">
              <span className="absolute inset-0 w-full h-full bg-gradient-to-r from-transparent via-white/20 to-transparent -translate-x-full group-hover:animate-[shimmer_1.5s_infinite]" />
              <Flame className="w-4 h-4 text-yellow-300" />
              Synthesis Quest
            </Button>
          </motion.div>
        )}

        {centeredNode && (
          <Card className="p-3 bg-background/80 backdrop-blur-lg">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Focus className="h-4 w-4 text-primary" />
                <span className="text-sm font-medium text-white">Focused: {centeredNode.title}</span>
              </div>
              <Button variant="ghost" size="sm" onClick={handleReset}>
                <Expand className="h-4 w-4" />
              </Button>
            </div>
          </Card>
        )}
      </div>

      {/* Live Hover Preview Pill */}
      <AnimatePresence>
        {hoveredNode && hoveredNode.id !== selectedNode?.id && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-20"
          >
            <div className="px-3.5 py-1.5 rounded-full bg-background/90 backdrop-blur-lg border border-border shadow-lg flex items-center gap-2 text-xs">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: getNodeColor(hoveredNode.status) }}
              />
              <span className="font-semibold text-white max-w-[220px] truncate">{hoveredNode.title}</span>
              {hoveredNode.category && (
                <span className="text-muted-foreground hidden sm:inline">· {hoveredNode.category}</span>
              )}
              {hoveredNode.mastery > 0 && (
                <Badge variant="secondary" className="text-[10px] py-0 px-1.5">
                  {hoveredNode.mastery}%
                </Badge>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Empty Filter State Banner */}
      {forceNodes.length === 0 && (
        <div className="pointer-events-auto absolute inset-0 flex items-center justify-center z-10 px-4">
          <Card className="p-5 max-w-sm text-center bg-background/90 backdrop-blur-lg border-border space-y-3">
            <Compass className="h-7 w-7 text-primary mx-auto" />
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-white">No topics in this view yet</h3>
              <p className="text-xs text-muted-foreground">
                {viewFilter === "mastered"
                  ? "Complete lessons and quizzes (80%+ mastery) to light up mastered gold stars here."
                  : viewFilter === "my_web"
                    ? "Start any course or log an agentic session to build your personal constellation."
                    : "Try clearing your search or expanding the time horizon."}
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => {
                setViewFilter("all");
                setSearchQuery("");
                setTimeRange([365]);
                setCenteredNode(null);
              }}
            >
              Show Global Atlas ({allNodes.length})
            </Button>
          </Card>
        </div>
      )}

      <div className="absolute top-4 right-4 z-10 flex flex-col gap-2">
        <Button
          variant="outline"
          size="icon"
          onClick={handleZoomToFit}
          title="Fit constellation in view"
          className="bg-background/80 backdrop-blur"
        >
          <Maximize2 className="h-4 w-4" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          onClick={handleReset}
          title="Reset camera & focus (Esc)"
          className="bg-background/80 backdrop-blur"
        >
          <RotateCcw className="h-4 w-4" />
        </Button>
      </div>

      <div className="absolute bottom-24 md:bottom-8 left-4 right-4 md:left-20 md:right-20 z-10">
        <Card className="p-3.5 bg-background/85 backdrop-blur-lg max-w-md mx-auto space-y-2.5">
          <div className="flex items-center justify-between gap-1">
            {(["all", "my_web", "mastered"] as const).map((mode) => (
              <Button
                key={mode}
                size="sm"
                variant={viewFilter === mode ? "default" : "outline"}
                className="h-7 text-xs flex-1 gap-1"
                onClick={() => {
                  setViewFilter(mode);
                  setCenteredNode(null);
                }}
              >
                <span>
                  {mode === "all" ? "Global Atlas" : mode === "my_web" ? "My Web" : "Mastered"}
                </span>
                <span className="opacity-70 text-[10px]">({filterCounts[mode]})</span>
              </Button>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">Time Horizon</span>
            <span className="text-xs font-medium text-white">
              {timeRange[0] >= 365 ? "All Time" : `Last ${timeRange[0]} days`}
            </span>
          </div>
          <Slider value={timeRange} onValueChange={setTimeRange} min={7} max={365} step={1} className="w-full" />
        </Card>
      </div>

      <div ref={containerRef} className="absolute inset-0 z-0" onClick={handleAxisClick}>
        <ForceGraph3D
          ref={graphRef}
          width={containerSize.width}
          height={containerSize.height}
          graphData={{ nodes: forceNodes, links: forceEdges }}
          nodeLabel="title"
          nodeColor={(node: any) => getNodeColor(node.status)}
          nodeRelSize={6}
          nodeThreeObject={(node: any) => {
            const size = getNodeSize(node.mastery, node.status);
            const color = getNodeColor(node.status);
            const isSelected = selectedNode?.id === node.id;

            const material = new THREE.MeshPhongMaterial({
              color: color,
              emissive: color,
              emissiveIntensity: isSelected ? 1.15 : node.status === 'learning' || node.status === 'mastered' ? 0.8 : 0.2,
              transparent: true,
              opacity: isSelected ? 1 : node.status === 'unexplored' ? 0.5 : 0.9,
            });
            const geometry = new THREE.SphereGeometry(size, 24, 24);
            const sphere = new THREE.Mesh(geometry, material);

            if (isSelected) {
              const group = new THREE.Group();
              group.add(sphere);
              const haloGeo = new THREE.SphereGeometry(size * 1.45, 20, 20);
              const haloMat = new THREE.MeshBasicMaterial({
                color: 0x38bdf8,
                transparent: true,
                opacity: 0.25,
                wireframe: true,
              });
              group.add(new THREE.Mesh(haloGeo, haloMat));
              return group;
            }
            return sphere;
          }}
          linkColor={() => "rgba(59, 130, 246, 0.4)"} // Faint Neon Blue links
          linkWidth={(link: any) => 1 + (link.strength || 1) * 0.2}
          linkDirectionalParticles={2}
          linkDirectionalParticleWidth={2}
          backgroundColor="#0f172a"
          onNodeClick={handleNodeClick}
          onNodeHover={(node: any) => setHoveredNode((node as GraphNode) || null)}
        />
      </div>

      {selectedNode && (
        <motion.div
          className="absolute bottom-24 md:bottom-28 left-4 right-4 md:left-auto md:right-20 z-20"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
        >
          <Card className="p-4 w-full md:w-80 max-w-sm mx-auto md:mx-0 bg-background/95 backdrop-blur-lg space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex-1 min-w-0">
                <h3 className="font-semibold text-white leading-snug">{selectedNode.title}</h3>
                <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                  {selectedNode.category && <Badge variant="secondary" className="text-[10px]">{selectedNode.category}</Badge>}
                  <Badge
                    variant="outline"
                    className={
                      selectedNode.status === "mastered" ? "text-yellow-500 border-yellow-500 text-[10px] capitalize" :
                      selectedNode.status === "learning" ? "text-primary border-primary text-[10px] capitalize" :
                      "text-gray-400 border-gray-500 text-[10px] capitalize"
                    }
                  >
                    {selectedNode.status}
                  </Badge>
                </div>
                <p className="text-[10px] text-muted-foreground mt-1.5">
                  {describeNodeAxisPosition(selectedNode, graphData?.axes)}
                </p>
              </div>
              <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={() => setSelectedNode(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            {selectedNode.status !== "unexplored" && (
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-muted-foreground">Mastery</span>
                  <span className="font-medium text-white">{selectedNode.mastery}%</span>
                </div>
                <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      selectedNode.status === "mastered" ? "bg-yellow-500" : "bg-primary"
                    }`}
                    style={{ width: `${selectedNode.mastery}%` }}
                  />
                </div>
              </div>
            )}

            {selectedNeighbors.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-border/60">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <GitBranch className="h-3 w-3 text-primary" />
                  Connected Topics ({selectedNeighbors.length})
                </p>
                <div className="flex flex-wrap gap-1">
                  {selectedNeighbors.map(({ node: nb }) => (
                    <button
                      key={nb.id}
                      type="button"
                      onClick={() => handleNodeClick(nb)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-muted/70 hover:bg-primary/20 text-foreground border border-border/60 transition-colors max-w-full"
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: getNodeColor(nb.status) }}
                      />
                      <span className="truncate max-w-[140px]">{nb.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <Link href={courseUrl(selectedNode.id, selectedNode.title)} className="flex-1">
                <Button size="sm" className="w-full text-white">Explore Topic</Button>
              </Link>
              {centeredNode && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleReset}
                  title="Show full map"
                >
                  <Expand className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </Card>
        </motion.div>
      )}

      {/* Axis definition popover (opened by clicking an axis pole). */}
      {selectedAxis && (
        <motion.div
          className="absolute top-16 right-4 z-20 w-72 max-w-[calc(100vw-2rem)]"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
        >
          <Card className="p-4 bg-background/95 backdrop-blur-lg border border-border">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <span
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ backgroundColor: selectedAxis.hex }}
                />
                <h3 className="font-semibold text-white uppercase text-sm">
                  {selectedAxis.key}-axis
                </h3>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setSelectedAxis(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-sm font-medium text-white mb-1">{selectedAxis.label}</p>
            {selectedAxis.poleLabel && (
              <p className="text-[11px] text-muted-foreground mb-1">
                You clicked the{" "}
                <span className="text-foreground font-medium">{selectedAxis.poleLabel}</span> end.
              </p>
            )}
            <p className="text-xs text-muted-foreground leading-relaxed">{selectedAxis.desc}</p>
          </Card>
        </motion.div>
      )}

      {/* Synthesis Quest AI Modal */}
      <AnimatePresence>
        {showSynthesis && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="absolute right-4 bottom-4 md:right-8 md:bottom-8 w-full md:w-[400px] h-[600px] max-h-[80vh] bg-background/95 backdrop-blur-xl border rounded-xl shadow-2xl overflow-hidden z-50 flex flex-col"
          >
            <AiChat 
              synthesisTopics={synthesisTopicsStr} 
              onClose={() => setShowSynthesis(false)} 
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// Touch-friendly 2D fallback for narrow viewports. Lists every topic with a
// search box; tapping a node opens an inline detail panel with mastery + a
// link into the topic. Replaces ForceGraph3D (broken on touch) below 768px.
function MobileKnowledgeList({
  nodes,
  axes,
}: {
  nodes: GraphNode[];
  axes?: { x: string; y: string; z: string };
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "my_web" | "mastered">("all");
  const [selected, setSelected] = useState<GraphNode | null>(null);

  const myWebCount = nodes.filter((n) => n.status !== "unexplored" || n.mastery > 0).length;
  const masteredCount = nodes.filter((n) => n.status === "mastered" || n.mastery >= 80).length;

  const byFilter =
    filter === "my_web"
      ? nodes.filter((n) => n.status !== "unexplored" || n.mastery > 0)
      : filter === "mastered"
        ? nodes.filter((n) => n.status === "mastered" || n.mastery >= 80)
        : nodes;

  const filtered = query.trim()
    ? byFilter.filter(
        (n) =>
          n.title.toLowerCase().includes(query.toLowerCase()) ||
          n.category?.toLowerCase().includes(query.toLowerCase())
      )
    : byFilter;

  const statusColor: Record<GraphNode["status"], string> = {
    mastered: "#fbbf24",
    learning: "#3b82f6",
    discovered: "#f59e0b",
    unexplored: "#334155",
  };

  return (
    <div className="flex-1 w-full min-h-[calc(100dvh-3.5rem-5rem)] bg-[#0f172a] flex flex-col">
      <div className="shrink-0 p-4 pb-2 space-y-2">
        <div>
          <h2 className="text-base font-semibold text-white">Knowledge Map</h2>
          {axes && (
            <p className="text-[10px] text-muted-foreground/70 mt-0.5 leading-tight">
              {axes.x} · {axes.y} · {axes.z}
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {([
            { id: "all", label: `All (${nodes.length})` },
            { id: "my_web", label: `My Web (${myWebCount})` },
            { id: "mastered", label: `Mastered (${masteredCount})` },
          ] as const).map((tab) => (
            <Button
              key={tab.id}
              type="button"
              size="sm"
              variant={filter === tab.id ? "default" : "outline"}
              className="h-7 text-[11px] flex-1 px-2"
              onClick={() => setFilter(tab.id)}
            >
              {tab.label}
            </Button>
          ))}
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search topics…"
            className="pl-9 pr-8 h-10"
            data-testid="mobile-graph-search"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-white"
              aria-label="Clear"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4">
        <ul className="space-y-1.5">
          {filtered.map((node) => (
            <li key={node.id}>
              <button
                onClick={() => setSelected(node)}
                className="w-full text-left flex items-center gap-3 px-3 py-3 rounded-lg bg-background/40 border border-border/40 active:bg-background/60"
                data-testid={`mobile-graph-node-${node.id}`}
              >
                <span
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ backgroundColor: statusColor[node.status] }}
                />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-white truncate">{node.title}</span>
                  <span className="block text-xs text-muted-foreground">{node.category}</span>
                </span>
                <Badge variant="outline" className="text-[10px] capitalize shrink-0">
                  {node.status}
                </Badge>
              </button>
            </li>
          ))}
          {filtered.length === 0 && (
            <li className="py-8 text-center text-sm text-muted-foreground">No topics match.</li>
          )}
        </ul>
      </div>

      {selected && (
        <div className="shrink-0 border-t border-border bg-background/95 p-4">
          <div className="flex items-start justify-between">
            <div className="min-w-0">
              <h3 className="font-semibold text-white">{selected.title}</h3>
              <p className="text-xs text-muted-foreground capitalize">
                {selected.category} · {selected.status}
              </p>
            </div>
            <button
              onClick={() => setSelected(null)}
              className="text-muted-foreground hover:text-white"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {selected.status !== "unexplored" && (
            <div className="mt-2">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-muted-foreground">Mastery</span>
                <span className="text-white">{selected.mastery}%</span>
              </div>
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all"
                  style={{ width: `${selected.mastery}%` }}
                />
              </div>
            </div>
          )}
          <Link href={courseUrl(selected.id, selected.title)} className="block mt-3">
            <Button size="sm" className="w-full text-white">
              Explore Topic
            </Button>
          </Link>
        </div>
      )}
    </div>
  );
}
