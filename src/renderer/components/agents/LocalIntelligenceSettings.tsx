import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import {
  SemanticRetrievalResult,
  RetrievalBenchmarkMetric,
  LocalModelInfo,
  EnhancedSemanticSearchSettings
} from '../../../shared/types';
import {
  RotateCw,
  Search,
  BarChart,
  Cpu,
  Download,
  Trash2,
  Layers,
  Sparkles
} from 'lucide-react';

export const LocalIntelligenceSettings: React.FC = () => {
  const { activeProjectId } = useApp();
  const [indexStatus, setIndexStatus] = useState<{ indexedCount: number; modelName: string; isReady: boolean } | null>(null);
  const [modelInfo, setModelInfo] = useState<LocalModelInfo | null>(null);
  const [enhancedSettings, setEnhancedSettings] = useState<EnhancedSemanticSearchSettings | null>(null);
  const [isRebuilding, setIsRebuilding] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SemanticRetrievalResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [benchmarkMetrics, setBenchmarkMetrics] = useState<RetrievalBenchmarkMetric[]>([]);
  const [isBenchmarking, setIsBenchmarking] = useState(false);

  // Local Ollama Execution Provider State
  const [ollamaEndpoint, setOllamaEndpoint] = useState('http://localhost:11434');
  const [ollamaHealth, setOllamaHealth] = useState<{ available: boolean; version?: string; modelCount?: number; error?: string; latencyMs?: number } | null>(null);
  const [ollamaModels, setOllamaModels] = useState<Array<{ name: string; parameterSize?: string }>>([]);
  const [ollamaChecking, setOllamaChecking] = useState(false);

  const checkOllama = useCallback(async () => {
    if (!window.mindmeshApi?.providerCheckOllamaHealth) return;
    setOllamaChecking(true);
    try {
      const cfg = await window.mindmeshApi.providerGetOllamaConfig().catch(() => null);
      const endpoint = cfg?.baseUrl || ollamaEndpoint;
      if (cfg) setOllamaEndpoint(cfg.baseUrl);
      const health = await window.mindmeshApi.providerCheckOllamaHealth(endpoint);
      setOllamaHealth(health);
      if (health.available) {
        const models = await window.mindmeshApi.providerListOllamaModels(endpoint);
        setOllamaModels(models);
      } else {
        setOllamaModels([]);
      }
    } catch (err: unknown) {
      setOllamaHealth({ available: false, error: err instanceof Error ? err.message : String(err) });
      setOllamaModels([]);
    } finally {
      setOllamaChecking(false);
    }
  }, [ollamaEndpoint]);

  useEffect(() => {
    checkOllama();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadStatusAndSettings = useCallback(async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    try {
      const [status, mInfo, eSettings] = await Promise.all([
        window.mindmeshApi.getSemanticIndexStatus(activeProjectId),
        window.mindmeshApi.getLocalModelInfo(),
        window.mindmeshApi.getEnhancedSemanticSettings(activeProjectId)
      ]);
      setIndexStatus(status);
      setModelInfo(mInfo);
      setEnhancedSettings(eSettings);
    } catch (err: any) {
      console.error('Failed to load local intelligence settings:', err.message);
    }
  }, [activeProjectId]);

  useEffect(() => {
    loadStatusAndSettings();
  }, [loadStatusAndSettings]);

  const handleToggleEnhanced = async () => {
    if (!window.mindmeshApi || !enhancedSettings) return;
    const targetState = !enhancedSettings.enabled;

    if (targetState && modelInfo?.installStatus !== 'installed') {
      alert('Cannot enable Enhanced Semantic Search: The ONNX MiniLM model is not downloaded. Please download it below first.');
      return;
    }

    try {
      const updated = await window.mindmeshApi.updateEnhancedSemanticSettings({ enabled: targetState }, activeProjectId);
      setEnhancedSettings(updated);
      await loadStatusAndSettings();
    } catch (err: any) {
      alert(`Error toggling Enhanced Semantic Search: ${err.message}`);
    }
  };

  const handleDownloadModel = async () => {
    if (!window.mindmeshApi) return;
    setIsDownloading(true);
    try {
      const res = await window.mindmeshApi.downloadLocalModel();
      if (res.success) {
        alert(res.message);
      } else {
        alert(`Download failed: ${res.message}`);
      }
      await loadStatusAndSettings();
    } catch (err: any) {
      alert(`Download failed: ${err.message}`);
    } finally {
      setIsDownloading(false);
    }
  };

  const handleRemoveModel = async () => {
    if (!confirm('Are you sure you want to remove the downloaded local ONNX model?')) return;
    if (!window.mindmeshApi) return;
    try {
      await window.mindmeshApi.removeLocalModel();
      alert('Local model files removed. MindMesh will continue using the 64-D baseline vector engine.');
      await loadStatusAndSettings();
    } catch (err: any) {
      alert(`Error removing model: ${err.message}`);
    }
  };

  const handleRebuildIndex = async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    setIsRebuilding(true);
    try {
      const res = await window.mindmeshApi.rebuildSemanticIndex(activeProjectId);
      alert(`Semantic index successfully rebuilt: ${res.indexedCount} records processed in ${res.durationMs}ms.`);
      await loadStatusAndSettings();
    } catch (err: any) {
      alert(`Failed to rebuild index: ${err.message}`);
    } finally {
      setIsRebuilding(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectId || !searchQuery.trim() || !window.mindmeshApi) return;

    setIsSearching(true);
    try {
      const results = await window.mindmeshApi.querySemanticMemory({
        projectId: activeProjectId,
        query: searchQuery.trim(),
        topK: 8
      });
      setSearchResults(results);
    } catch (err: any) {
      alert(`Search failed: ${err.message}`);
    } finally {
      setIsSearching(false);
    }
  };

  const handleRunBenchmark = async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    setIsBenchmarking(true);
    try {
      const metrics = await window.mindmeshApi.evaluateHybridRetrieval(activeProjectId);
      setBenchmarkMetrics(metrics);
    } catch (err: any) {
      alert(`Benchmark failed: ${err.message}`);
    } finally {
      setIsBenchmarking(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div>
        <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 4px 0' }}>
          Tiered Local Intelligence &amp; Hybrid Semantic Memory
        </h2>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
          Dual-engine local retrieval: Permanent 64-D deterministic vector engine + Optional local ONNX MiniLM transformer embeddings.
        </p>
      </div>

      {/* Ollama Local Model Execution Provider Card */}
      <div style={{
        background: 'var(--bg-surface)',
        border: ollamaHealth?.available ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid var(--border-subtle)',
        borderRadius: '8px',
        padding: '16px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)' }}>
              Ollama Local Execution Server ({ollamaEndpoint})
            </div>
            <div style={{ fontSize: '12px', color: ollamaHealth?.available ? '#6ee7b7' : '#fca5a5', marginTop: '2px' }}>
              {ollamaChecking
                ? 'Checking Ollama server availability...'
                : ollamaHealth?.available
                ? `Connected${ollamaHealth.version ? ` (v${ollamaHealth.version})` : ''} — ${ollamaModels.length} installed model(s)`
                : ollamaHealth?.error || 'Ollama not reachable.'}
            </div>
          </div>
          <button
            onClick={checkOllama}
            disabled={ollamaChecking}
            className="btn btn-secondary"
            style={{ fontSize: '12px', padding: '6px 12px', display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <RotateCw size={13} className={ollamaChecking ? 'animate-spin' : ''} />
            <span>{ollamaHealth?.available ? 'Refresh' : 'Retry Connection'}</span>
          </button>
        </div>
        {ollamaModels.length > 0 && (
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {ollamaModels.map(m => (
              <span
                key={m.name}
                style={{
                  fontSize: '11px',
                  padding: '2px 8px',
                  borderRadius: '6px',
                  background: 'rgba(16, 185, 129, 0.12)',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  color: '#6ee7b7'
                }}
              >
                {m.name}{m.parameterSize ? ` (${m.parameterSize})` : ''}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Enhanced Semantic Search Toggle & Configuration Card */}
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '8px',
        padding: '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{
              width: '38px',
              height: '38px',
              borderRadius: '8px',
              background: enhancedSettings?.enabled ? 'rgba(168, 85, 247, 0.15)' : 'rgba(255, 255, 255, 0.05)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: enhancedSettings?.enabled ? '#c084fc' : 'var(--text-muted)'
            }}>
              <Sparkles size={20} />
            </div>
            <div>
              <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)' }}>
                Enhanced Semantic Search (ONNX MiniLM)
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Combines 384-dimensional contextual sentence embeddings with lexical matching and recency weighting.
              </div>
            </div>
          </div>

          <button
            onClick={handleToggleEnhanced}
            className={`btn ${enhancedSettings?.enabled ? 'btn-primary' : 'btn-secondary'}`}
            style={{ fontSize: '12px', padding: '6px 14px' }}
          >
            {enhancedSettings?.enabled ? 'Enabled (ON)' : 'Disabled (OFF)'}
          </button>
        </div>

        {/* Weights & Explanation */}
        <div style={{
          background: 'var(--bg-app)',
          padding: '12px 14px',
          borderRadius: '6px',
          border: '1px solid var(--border-subtle)',
          fontSize: '12px',
          color: 'var(--text-muted)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '8px'
        }}>
          <div>
            <strong>Active Hybrid Formula:</strong>{' '}
            {enhancedSettings?.enabled ? (
              <span style={{ color: '#c084fc' }}>
                35% Lexical (BM25) + 15% Deterministic (64-D) + 40% MiniLM (384-D) + 10% Recency/Verification
              </span>
            ) : (
              <span style={{ color: '#60a5fa' }}>
                60% Lexical (FTS/BM25) + 35% Deterministic (64-D Baseline) + 5% Recency/Verification
              </span>
            )}
          </div>
          <div>
            Mode: <strong>{enhancedSettings?.enabled ? 'Enhanced Hybrid (Tier 2)' : 'Baseline Deterministic (Tier 1)'}</strong>
          </div>
        </div>
      </div>

      {/* Model Manager & Separate Index Status */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
        {/* Baseline 64-D Engine Status */}
        <div style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '8px',
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '12px'
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
              <Cpu size={18} style={{ color: 'var(--accent-blue)' }} />
              <strong style={{ fontSize: '14px', color: 'var(--text-main)' }}>Baseline Engine (Deterministic)</strong>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: '1.5' }}>
              Model: <code>local_hybrid_dense_v1</code> (64 dimensions)<br />
              Requirement: Zero downloads, &lt;2ms CPU runtime<br />
              Status: <span style={{ color: '#4ade80' }}>Permanent Default (Active, {indexStatus?.indexedCount || 0} records indexed)</span>
            </div>
          </div>
          <button
            onClick={handleRebuildIndex}
            disabled={isRebuilding}
            className="btn btn-secondary"
            style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px' }}
          >
            <RotateCw size={13} className={isRebuilding ? 'animate-spin' : ''} />
            {isRebuilding ? 'Rebuilding Index...' : 'Rebuild Derived Index'}
          </button>
        </div>

        {/* Optional ONNX MiniLM Model Manager */}
        <div style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '8px',
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '12px'
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
              <Layers size={18} style={{ color: '#c084fc' }} />
              <strong style={{ fontSize: '14px', color: 'var(--text-main)' }}>Neural Model (all-MiniLM-L6-v2)</strong>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: '1.5' }}>
              Dimension: 384 dimensions (quantized local ONNX)<br />
              Install Status:{' '}
              {modelInfo?.installStatus === 'installed' ? (
                <span style={{ color: '#4ade80', fontWeight: 600 }}>Installed ({Math.round((modelInfo?.sizeBytes || 0) / 1024)} KB)</span>
              ) : (
                <span style={{ color: 'var(--text-muted)' }}>Not Installed (Optional)</span>
              )}<br />
              Runtime: Local CPU (DirectML compatible)
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            {modelInfo?.installStatus !== 'installed' ? (
              <button
                onClick={handleDownloadModel}
                disabled={isDownloading}
                className="btn btn-primary"
                style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px' }}
              >
                <Download size={13} />
                {isDownloading ? 'Downloading...' : 'Download Model (~90MB)'}
              </button>
            ) : (
              <button
                onClick={handleRemoveModel}
                className="btn btn-secondary"
                style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px', color: '#f87171' }}
              >
                <Trash2 size={13} /> Remove Model
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Hybrid Retrieval Test Query */}
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '8px',
        padding: '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px'
      }}>
        <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Search size={18} style={{ color: 'var(--accent-blue)' }} /> Test Hybrid Semantic Retrieval
        </h3>

        <form onSubmit={handleSearch} style={{ display: 'flex', gap: '10px' }}>
          <input
            type="text"
            placeholder="Search decisions, constraints, tasks, or code concepts..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            style={{
              flex: 1,
              padding: '8px 12px',
              background: 'var(--bg-app)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '6px',
              color: 'var(--text-main)',
              fontSize: '13px'
            }}
          />
          <button
            type="submit"
            disabled={isSearching}
            className="btn btn-primary"
            style={{ padding: '8px 16px', fontSize: '13px' }}
          >
            {isSearching ? 'Searching...' : 'Hybrid Query'}
          </button>
        </form>

        {searchResults.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '6px' }}>
            {searchResults.map(res => (
              <div
                key={res.recordId}
                style={{
                  padding: '10px 14px',
                  background: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text-main)' }}>
                      [{res.recordType.toUpperCase()}] {res.title}
                    </span>
                    {res.verificationStatus && (
                      <span style={{
                        fontSize: '10px',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        background: res.verificationStatus === 'approved' || res.verificationStatus === 'confirmed' ? 'rgba(74, 222, 128, 0.15)' : 'rgba(255, 255, 255, 0.05)',
                        color: res.verificationStatus === 'approved' || res.verificationStatus === 'confirmed' ? '#4ade80' : 'var(--text-muted)'
                      }}>
                        {res.verificationStatus}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '8px', fontSize: '11px', alignItems: 'center' }}>
                    {res.methodsMatched?.map(m => (
                      <span key={m} style={{ fontSize: '10px', padding: '2px 5px', borderRadius: '4px', background: 'rgba(255, 255, 255, 0.05)', color: 'var(--text-muted)' }}>
                        {m}
                      </span>
                    ))}
                    <strong style={{ color: '#4ade80' }}>Hybrid: {Math.round(res.hybridScore * 100)}%</strong>
                  </div>
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  {res.snippet}
                </div>
                {res.scoreBreakdown && (
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', gap: '12px' }}>
                    <span>Lexical: {Math.round(res.scoreBreakdown.lexicalScore * 100)}%</span>
                    <span>Deterministic (64D): {Math.round(res.scoreBreakdown.deterministicScore * 100)}%</span>
                    {res.scoreBreakdown.neuralScore > 0 && <span>Neural (384D): {Math.round(res.scoreBreakdown.neuralScore * 100)}%</span>}
                    <span>Source: {res.provenance}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Retrieval Evaluation & Benchmarking */}
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '8px',
        padding: '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <BarChart size={18} style={{ color: 'var(--accent-blue)' }} /> Retrieval Quality & Latency Benchmark
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '2px 0 0 0' }}>
              Evaluates Precision, Recall, NDCG@5, and Latency comparing Lexical versus Semantic versus Hybrid Retrieval.
            </p>
          </div>
          <button
            onClick={handleRunBenchmark}
            disabled={isBenchmarking}
            className="btn btn-secondary"
            style={{ fontSize: '12px', padding: '6px 12px' }}
          >
            {isBenchmarking ? 'Evaluating...' : 'Run Benchmark'}
          </button>
        </div>

        {benchmarkMetrics.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '8px 10px' }}>Test Query</th>
                  <th style={{ padding: '8px 10px' }}>Mode</th>
                  <th style={{ padding: '8px 10px' }}>Lexical P</th>
                  <th style={{ padding: '8px 10px' }}>Semantic P</th>
                  <th style={{ padding: '8px 10px' }}>Hybrid P</th>
                  <th style={{ padding: '8px 10px' }}>NDCG@5</th>
                  <th style={{ padding: '8px 10px' }}>Latency</th>
                </tr>
              </thead>
              <tbody>
                {benchmarkMetrics.map((m, idx) => (
                  <tr key={idx} style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.03)' }}>
                    <td style={{ padding: '8px 10px', color: 'var(--text-main)' }}>"{m.query}"</td>
                    <td style={{ padding: '8px 10px', color: '#c084fc' }}>{m.mode || 'hybrid'}</td>
                    <td style={{ padding: '8px 10px', color: '#a78bfa' }}>{Math.round(m.lexicalPrecision * 100)}%</td>
                    <td style={{ padding: '8px 10px', color: '#60a5fa' }}>{Math.round(m.semanticPrecision * 100)}%</td>
                    <td style={{ padding: '8px 10px', color: '#4ade80', fontWeight: 600 }}>{Math.round(m.hybridPrecision * 100)}%</td>
                    <td style={{ padding: '8px 10px', color: '#fbbf24', fontWeight: 600 }}>{m.ndcgAt5 ?? 1.0}</td>
                    <td style={{ padding: '8px 10px', color: 'var(--text-muted)' }}>{m.latencyMs}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
