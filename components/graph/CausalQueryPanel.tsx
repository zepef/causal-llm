'use client';

// DEMOCRITUS - Causal Query Panel
// UI for querying causal relationships in the graph

import { useState, useMemo } from 'react';
import { useGraphStore, useQueryResult } from '@/stores/graphStore';
import type { CausalNode, CausalQueryResult, RelationType } from '@/types/graph';
import {
  ALL_RELATIONS,
  CAUSAL_RELATIONS,
  RELATION_SEMANTICS,
  type TraversalOptions,
} from '@/lib/graph/relations';

type Polarity = NonNullable<CausalQueryResult['netPolarity']>;

const polarityStyle: Record<Polarity, { label: string; className: string; title: string }> = {
  positive: { label: '+', className: 'bg-green-700 text-white', title: 'Positive: more source, more target' },
  negative: { label: '−', className: 'bg-red-700 text-white', title: 'Negative: more source, less target' },
  unknown: {
    label: '?',
    className: 'bg-gray-600 text-gray-200',
    title: 'Unknown sign: an unsigned relation (modulates, mediates) or conflicting relations on a step',
  },
  mixed: {
    label: '±',
    className: 'bg-yellow-700 text-white',
    title: 'Mixed: paths with opposite signs, the net effect depends on magnitudes',
  },
};

function PolarityBadge({ polarity }: { polarity: Polarity }) {
  const style = polarityStyle[polarity];
  return (
    <span
      title={style.title}
      className={`inline-flex w-5 h-5 items-center justify-center rounded text-xs font-bold ${style.className}`}
    >
      {style.label}
    </span>
  );
}

const signLabel = (r: RelationType) =>
  RELATION_SEMANTICS[r].causal
    ? { 1: '+', [-1]: '−', 0: '?' }[RELATION_SEMANTICS[r].sign]
    : 'non-causal';

interface CausalQueryPanelProps {
  onNodeClick?: (nodeId: string) => void;
}

const queryLabels: Record<string, string> = {
  causes: 'Direct Causes',
  effects: 'Direct Effects',
  ancestors: 'All Ancestors',
  descendants: 'All Descendants',
  rootCauses: 'Root Causes',
  ultimateEffects: 'Ultimate Effects',
  path: 'Causal Path',
};

export function CausalQueryPanel({ onNodeClick }: CausalQueryPanelProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string>('');
  const [targetNodeId, setTargetNodeId] = useState<string>('');
  // Text typed in the target search box; it selects a node once it matches a label
  const [targetQuery, setTargetQuery] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [relations, setRelations] = useState<Set<RelationType>>(() => new Set(CAUSAL_RELATIONS));
  const [minConfidence, setMinConfidence] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const options: TraversalOptions = { relations, minConfidence };

  const toggleRelation = (r: RelationType) =>
    setRelations((prev) => {
      const next = new Set(prev);
      if (next.has(r)) next.delete(r);
      else next.add(r);
      return next;
    });

  const graph = useGraphStore((s) => s.graph);
  const queryResult = useQueryResult();
  const queryCauses = useGraphStore((s) => s.queryCauses);
  const queryEffects = useGraphStore((s) => s.queryEffects);
  const queryAncestors = useGraphStore((s) => s.queryAncestors);
  const queryDescendants = useGraphStore((s) => s.queryDescendants);
  const queryRootCauses = useGraphStore((s) => s.queryRootCauses);
  const queryUltimateEffects = useGraphStore((s) => s.queryUltimateEffects);
  const queryPath = useGraphStore((s) => s.queryPath);
  const clearQueryResult = useGraphStore((s) => s.clearQueryResult);
  const highlightQueryResults = useGraphStore((s) => s.highlightQueryResults);
  const selectNode = useGraphStore((s) => s.selectNode);

  // Get all nodes for selection
  const allNodes = useMemo(() => graph.getAllNodes(), [graph]);

  // Filter nodes by search query
  const filteredNodes = useMemo(() => {
    if (!searchQuery) return allNodes.slice(0, 20);
    const query = searchQuery.toLowerCase();
    return allNodes
      .filter((n) => n.label.toLowerCase().includes(query))
      .slice(0, 20);
  }, [allNodes, searchQuery]);

  const handleQuery = (type: string) => {
    if (!selectedNodeId) return;

    switch (type) {
      case 'causes':
        queryCauses(selectedNodeId, options);
        break;
      case 'effects':
        queryEffects(selectedNodeId, options);
        break;
      case 'ancestors':
        queryAncestors(selectedNodeId, options);
        break;
      case 'descendants':
        queryDescendants(selectedNodeId, options);
        break;
      case 'rootCauses':
        queryRootCauses(selectedNodeId, options);
        break;
      case 'ultimateEffects':
        queryUltimateEffects(selectedNodeId, options);
        break;
      case 'path':
        // A node is not a cause of itself: a 0-step "path" has no polarity
        if (targetNodeId && targetNodeId !== selectedNodeId) {
          queryPath(selectedNodeId, targetNodeId, options);
        }
        break;
    }
  };

  const handleHighlight = () => {
    highlightQueryResults();
  };

  const handleNodeClick = (node: CausalNode) => {
    selectNode(node.id);
    onNodeClick?.(node.id);
  };

  const selectedNode = selectedNodeId ? graph.getNode(selectedNodeId) : null;
  const targetNode = targetNodeId ? graph.getNode(targetNodeId) : null;

  return (
    <div className="bg-gray-900 rounded-lg p-4 border border-gray-800">
      <h3 className="font-semibold text-white mb-4">Causal Queries</h3>

      {/* Node Selection */}
      <div className="space-y-3 mb-4">
        <div>
          <label className="text-xs text-gray-400 block mb-1">Search Node</label>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search concepts..."
            className="w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        {/* Node List */}
        <div className="max-h-32 overflow-y-auto space-y-1">
          {filteredNodes.map((node) => (
            <button
              key={node.id}
              onClick={() => setSelectedNodeId(node.id)}
              className={`w-full text-left px-2 py-1 rounded text-sm transition-colors ${
                selectedNodeId === node.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
              }`}
            >
              {node.label}
            </button>
          ))}
          {filteredNodes.length === 0 && (
            <p className="text-xs text-gray-500 text-center py-2">No nodes found</p>
          )}
        </div>

        {selectedNode && (
          <div className="text-xs text-gray-400">
            Selected: <span className="text-blue-400">{selectedNode.label}</span>
          </div>
        )}
      </div>

      {/* Relation filter */}
      <div className="mb-4 bg-gray-800/60 rounded p-2">
        <button
          onClick={() => setShowFilters((v) => !v)}
          className="w-full flex items-center justify-between text-xs text-gray-300"
        >
          <span>
            Following {relations.size}/{ALL_RELATIONS.length} relations
            {relations.has('correlates_with') ? ' (incl. correlations)' : ''}
            {minConfidence > 0 ? `, confidence ≥ ${minConfidence.toFixed(2)}` : ''}
          </span>
          <span className="text-gray-500">{showFilters ? '▲' : '▼'}</span>
        </button>
        {showFilters && (
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap gap-1">
              {ALL_RELATIONS.map((r) => (
                <button
                  key={r}
                  onClick={() => toggleRelation(r)}
                  title={`Sign: ${signLabel(r)}`}
                  className={`px-1.5 py-0.5 rounded text-[11px] ${
                    relations.has(r) ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-400'
                  }`}
                >
                  {r} <span className="opacity-70">{signLabel(r)}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2 text-[11px]">
              <button onClick={() => setRelations(new Set(CAUSAL_RELATIONS))} className="text-blue-400 hover:underline">
                Causal only
              </button>
              <button onClick={() => setRelations(new Set(ALL_RELATIONS))} className="text-blue-400 hover:underline">
                All
              </button>
            </div>
            <label className="block text-[11px] text-gray-400">
              Min confidence: {minConfidence.toFixed(2)}
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={minConfidence}
                onChange={(e) => setMinConfidence(Number(e.target.value))}
                className="w-full"
              />
            </label>
          </div>
        )}
      </div>

      {/* Query Buttons */}
      <div className="grid grid-cols-2 gap-2 mb-4">
        <button
          onClick={() => handleQuery('causes')}
          disabled={!selectedNodeId}
          className="px-3 py-2 bg-red-600/30 text-red-400 rounded text-xs hover:bg-red-600/50 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          What causes this?
        </button>
        <button
          onClick={() => handleQuery('effects')}
          disabled={!selectedNodeId}
          className="px-3 py-2 bg-green-600/30 text-green-400 rounded text-xs hover:bg-green-600/50 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          What does this affect?
        </button>
        <button
          onClick={() => handleQuery('ancestors')}
          disabled={!selectedNodeId}
          className="px-3 py-2 bg-purple-600/30 text-purple-400 rounded text-xs hover:bg-purple-600/50 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          All Ancestors
        </button>
        <button
          onClick={() => handleQuery('descendants')}
          disabled={!selectedNodeId}
          className="px-3 py-2 bg-blue-600/30 text-blue-400 rounded text-xs hover:bg-blue-600/50 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          All Descendants
        </button>
        <button
          onClick={() => handleQuery('rootCauses')}
          disabled={!selectedNodeId}
          className="px-3 py-2 bg-orange-600/30 text-orange-400 rounded text-xs hover:bg-orange-600/50 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Root Causes
        </button>
        <button
          onClick={() => handleQuery('ultimateEffects')}
          disabled={!selectedNodeId}
          className="px-3 py-2 bg-teal-600/30 text-teal-400 rounded text-xs hover:bg-teal-600/50 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Ultimate Effects
        </button>
      </div>

      {/* Path Finder */}
      <div className="border-t border-gray-800 pt-4 mb-4">
        <h4 className="text-sm font-medium text-gray-300 mb-2 flex items-center gap-2">
          <span>🔍</span>
          Shortest Path Finder
        </h4>

        {/* Target Node Search */}
        <div className="mb-2">
          <label className="text-xs text-gray-500 block mb-1">Target Node</label>
          <input
            type="text"
            value={targetQuery}
            onChange={(e) => {
              setTargetQuery(e.target.value);
              const found = allNodes.find(n =>
                n.label.toLowerCase() === e.target.value.trim().toLowerCase()
              );
              setTargetNodeId(found ? found.id : '');
            }}
            placeholder="Search target..."
            list="target-nodes"
            className="w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-yellow-500"
          />
          <datalist id="target-nodes">
            {allNodes.map((node) => (
              <option key={node.id} value={node.label} />
            ))}
          </datalist>
        </div>

        {/* Quick select from dropdown */}
        <select
          value={targetNodeId}
          onChange={(e) => {
            setTargetNodeId(e.target.value);
            setTargetQuery(graph.getNode(e.target.value)?.label ?? '');
          }}
          className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1.5 text-sm text-white mb-2"
        >
          <option value="">Or select from list...</option>
          {allNodes.slice(0, 50).map((node) => (
            <option key={node.id} value={node.id}>
              {node.label}
            </option>
          ))}
        </select>

        {targetNodeId && targetNodeId === selectedNodeId && (
          <p className="text-xs text-gray-400 mb-2">Choose a target other than the selected node.</p>
        )}

        {/* Path summary */}
        {selectedNode && targetNode && targetNodeId !== selectedNodeId && (
          <div className="bg-gray-800 rounded p-2 mb-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-blue-400 font-medium truncate max-w-[80px]" title={selectedNode.label}>
                {selectedNode.label}
              </span>
              <span className="text-yellow-400">→→→</span>
              <span className="text-green-400 font-medium truncate max-w-[80px]" title={targetNode.label}>
                {targetNode.label}
              </span>
            </div>
          </div>
        )}

        <button
          onClick={() => handleQuery('path')}
          disabled={!selectedNodeId || !targetNodeId || targetNodeId === selectedNodeId}
          className="w-full px-3 py-2 bg-yellow-600 text-white rounded text-xs font-medium hover:bg-yellow-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          Find Paths (up to 10 nodes)
        </button>
      </div>

      {/* Query Results */}
      {queryResult && (
        <div className="border-t border-gray-800 pt-4">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-sm font-medium text-gray-300">
              {queryLabels[queryResult.query] || queryResult.query}
            </h4>
            <div className="flex gap-2">
              <button
                onClick={handleHighlight}
                className="text-xs px-2 py-1 bg-blue-600/30 text-blue-400 rounded hover:bg-blue-600/50"
              >
                Highlight
              </button>
              <button
                onClick={clearQueryResult}
                className="text-xs px-2 py-1 bg-gray-700 text-gray-300 rounded hover:bg-gray-600"
              >
                Clear
              </button>
            </div>
          </div>

          {/* Paths Display */}
          {queryResult.query === 'path' && queryResult.paths && queryResult.paths.length === 0 && (
            <div className="bg-red-900/30 border border-red-700 rounded p-2 text-xs text-red-400 mb-3">
              No causal path through the selected relations
              {queryResult.minConfidence > 0 ? ` with confidence ≥ ${queryResult.minConfidence.toFixed(2)}` : ''}
            </div>
          )}

          {queryResult.paths && queryResult.paths.length > 0 && (
            <div className="mb-3">
              {/* Net effect */}
              {queryResult.netPolarity && (
                <div className="flex items-center gap-2 text-xs text-gray-300 mb-2">
                  <PolarityBadge polarity={queryResult.netPolarity} />
                  <span>
                    Net effect over {queryResult.paths.length}
                    {queryResult.truncated ? '+' : ''} path(s): {queryResult.netPolarity}
                  </span>
                </div>
              )}

              {/* Shortest Path Highlight */}
              <div className="bg-yellow-900/30 border border-yellow-700 rounded-lg p-3 mb-2">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-yellow-400 flex items-center gap-2">
                    {queryResult.pathPolarities?.[0] && <PolarityBadge polarity={queryResult.pathPolarities[0]} />}
                    Shortest Path ({queryResult.paths[0].length - 1} steps)
                  </span>
                  <button
                    onClick={handleHighlight}
                    className="text-xs px-2 py-0.5 bg-yellow-600 text-white rounded hover:bg-yellow-700"
                  >
                    Highlight in Graph
                  </button>
                </div>
                <div className="space-y-1">
                  {queryResult.paths[0].map((nodeId, j) => {
                    const node = graph.getNode(nodeId);
                    const isFirst = j === 0;
                    const isLast = j === queryResult.paths![0].length - 1;
                    const step = queryResult.pathSteps?.[0]?.[j];
                    return (
                      <div key={nodeId}>
                        <div className="flex items-center gap-2">
                          <span className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold ${
                            isFirst ? 'bg-blue-600 text-white' :
                            isLast ? 'bg-green-600 text-white' :
                            'bg-gray-600 text-gray-200'
                          }`}>
                            {j + 1}
                          </span>
                          <button
                            onClick={() => node && handleNodeClick(node)}
                            className={`text-sm hover:underline ${
                              isFirst ? 'text-blue-400' :
                              isLast ? 'text-green-400' :
                              'text-gray-300'
                            }`}
                          >
                            {node?.label || nodeId}
                          </button>
                          {node?.domain && (
                            <span className="text-xs text-gray-500">({node.domain})</span>
                          )}
                        </div>
                        {step && (
                          <div className="ml-7 text-[11px] text-yellow-500/80">↓ {step.relations.join(' / ')}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Alternative Paths */}
              {queryResult.paths.length > 1 && (
                <div>
                  <p className="text-xs text-gray-400 mb-1">
                    {queryResult.paths.length - 1}
                    {queryResult.truncated ? '+' : ''} alternative path(s):
                  </p>
                  <div className="max-h-32 overflow-y-auto space-y-1">
                    {queryResult.paths.slice(1, 6).map((path, i) => (
                      <div key={i} className="text-xs text-gray-300 bg-gray-800 rounded px-2 py-1.5">
                        <span className="mr-2 inline-flex items-center gap-1 align-middle">
                          {queryResult.pathPolarities?.[i + 1] && (
                            <PolarityBadge polarity={queryResult.pathPolarities[i + 1]} />
                          )}
                          <span className="text-gray-500">{path.length - 1} steps:</span>
                        </span>
                        {path.map((nodeId, j) => {
                          const node = graph.getNode(nodeId);
                          const step = queryResult.pathSteps?.[i + 1]?.[j];
                          return (
                            <span key={nodeId}>
                              <span className="text-gray-300">{node?.label || nodeId}</span>
                              {step && (
                                <span className="text-yellow-500"> —{step.relations.join('/')}→ </span>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    ))}
                    {queryResult.paths.length > 6 && (
                      <p className="text-xs text-gray-500">
                        ...and {queryResult.paths.length - 6} more paths
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Results List */}
          <div className="text-xs text-gray-400 mb-2">
            {queryResult.results.length} node(s) found
          </div>
          <div className="max-h-40 overflow-y-auto space-y-1">
            {queryResult.results.map((node) => (
              <button
                key={node.id}
                onClick={() => handleNodeClick(node)}
                className="w-full text-left px-2 py-1.5 bg-gray-800 rounded text-sm text-gray-300 hover:bg-gray-700 transition-colors flex items-center justify-between"
              >
                <span>{node.label}</span>
                {node.domain && (
                  <span className="text-xs text-gray-500">{node.domain}</span>
                )}
              </button>
            ))}
            {queryResult.results.length === 0 && (
              <p className="text-xs text-gray-500 text-center py-2">No results found</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
