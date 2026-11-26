import React, { useState } from 'react';
import { useApp, MemoryTab } from '../../state/AppContext';
import { DatabaseStatusBanner } from './DatabaseStatusBanner';
import { MemoryOverview } from './MemoryOverview';
import { TaskBoard } from './TaskBoard';
import { DecisionLedger } from './DecisionLedger';
import { FactLedger } from './FactLedger';
import { TimelineView } from './TimelineView';
import { HandoffView } from './HandoffView';
import { DocumentationViewer } from './DocumentationViewer';
import { BackupManager } from './BackupManager';
import { WorkflowWorkspace } from '../orchestration/WorkflowWorkspace';
import { AgentManager } from '../agents/AgentManager';
import { ExecutionCenter } from '../agents/ExecutionCenter';
import { PermissionCenter } from '../agents/PermissionCenter';
import { FileChangeReview } from '../agents/FileChangeReview';
import { LocalIntelligenceSettings } from '../agents/LocalIntelligenceSettings';
import { ProjectRiskOverview } from '../risk/ProjectRiskOverview';
import { IntelligenceCenter } from '../intelligence/IntelligenceCenter';
import { SearchResultItem } from '../../../shared/types';
import {
  LayoutDashboard,
  AlertTriangle,
  Layers,
  CheckCircle2,
  Shield,
  Clock,
  Sparkles,
  Search,
  BookOpen,
  HardDrive,
  GitBranch,
  Bot,
  Play,
  FileDiff,
  BarChart3,
  Cpu,
  LucideIcon
} from 'lucide-react';

const TABS: { id: MemoryTab; label: string; icon: LucideIcon }[] = [
  { id: 'overview', label: 'Project Overview', icon: LayoutDashboard },
  { id: 'risks', label: 'Predictive Risks', icon: AlertTriangle },
  { id: 'executions', label: 'Execution Center', icon: Play },
  { id: 'agents', label: 'Agent Management', icon: Bot },
  { id: 'permissions', label: 'Permission Center', icon: Shield },
  { id: 'file_diffs', label: 'File Change Review', icon: FileDiff },
  { id: 'evaluations', label: 'Intelligence & Performance', icon: BarChart3 },
  { id: 'intelligence', label: 'Local Intelligence', icon: Cpu },
  { id: 'orchestration', label: 'Multi-LLM Orchestration', icon: GitBranch },
  { id: 'tasks', label: 'Tasks & Dependencies', icon: Layers },
  { id: 'decisions', label: 'Decision Ledger', icon: CheckCircle2 },
  { id: 'facts', label: 'Facts & Constraints', icon: Shield },
  { id: 'timeline', label: 'Activity Timeline', icon: Clock },
  { id: 'handoffs', label: 'Context Handoffs', icon: Sparkles },
  { id: 'documentation', label: 'Living Documentation', icon: BookOpen },
  { id: 'backups', label: 'Backups & Recovery', icon: HardDrive },
  { id: 'search', label: 'Full-Text Search', icon: Search }
];

export const MemoryWorkspace: React.FC = () => {
  const { memoryTab, setMemoryTab, searchProjectMemory } = useApp();

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;

    setIsSearching(true);
    setHasSearched(true);
    try {
      const results = await searchProjectMemory(searchQuery.trim());
      setSearchResults(results);
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <div
      className="workspace-container"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        overflowY: 'auto',
        padding: '24px 28px',
        background: 'var(--bg-app)',
        maxWidth: '1400px',
        margin: '0 auto',
        width: '100%'
      }}
    >
      {/* Database Status Warning Banner (renders when disconnected or pending migrations) */}
      <DatabaseStatusBanner />

      {/* Sub-Navigation Tabs */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid var(--border-subtle)',
          paddingBottom: '14px',
          marginBottom: '24px',
          flexWrap: 'wrap',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = memoryTab === tab.id;

            return (
              <button
                key={tab.id}
                onClick={() => setMemoryTab(tab.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 14px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: isActive ? 600 : 500,
                  cursor: 'pointer',
                  background: isActive ? 'var(--bg-card)' : 'transparent',
                  border: isActive ? '1px solid var(--border-subtle)' : '1px solid transparent',
                  color: isActive ? '#f8fafc' : '#94a3b8',
                  boxShadow: isActive ? '0 2px 8px rgba(0, 0, 0, 0.2)' : 'none',
                  transition: 'all 0.15s ease'
                }}
                onMouseEnter={(e) => {
                  if (!isActive) e.currentTarget.style.color = '#f1f5f9';
                }}
                onMouseLeave={(e) => {
                  if (!isActive) e.currentTarget.style.color = '#94a3b8';
                }}
              >
                <Icon
                  size={15}
                  style={{
                    color: isActive ? '#38bdf8' : '#64748b'
                  }}
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Global Quick Search Shortcut */}
        {memoryTab !== 'search' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setMemoryTab('search');
            }}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                background: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px',
                padding: '6px 12px',
                width: '220px'
              }}
            >
              <Search size={14} style={{ color: '#64748b' }} />
              <input
                type="text"
                placeholder="Search memory..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#fff',
                  fontSize: '12px',
                  outline: 'none',
                  width: '100%'
                }}
              />
            </div>
          </form>
        )}
      </div>

      {/* Main Tab Content */}
      <div style={{ flex: 1 }}>
        {memoryTab === 'overview' && <MemoryOverview />}
        {memoryTab === 'risks' && <ProjectRiskOverview />}
        {memoryTab === 'executions' && <ExecutionCenter />}
        {memoryTab === 'agents' && <AgentManager />}
        {memoryTab === 'permissions' && <PermissionCenter />}
        {memoryTab === 'file_diffs' && <FileChangeReview />}
        {memoryTab === 'evaluations' && <IntelligenceCenter />}
        {memoryTab === 'intelligence' && <LocalIntelligenceSettings />}
        {memoryTab === 'orchestration' && <WorkflowWorkspace />}
        {memoryTab === 'tasks' && <TaskBoard />}
        {memoryTab === 'decisions' && <DecisionLedger />}
        {memoryTab === 'facts' && <FactLedger />}
        {memoryTab === 'timeline' && <TimelineView />}
        {memoryTab === 'handoffs' && <HandoffView />}
        {memoryTab === 'documentation' && <DocumentationViewer />}
        {memoryTab === 'backups' && <BackupManager />}

        {/* Full-Text Search View */}
        {memoryTab === 'search' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <form
              onSubmit={handleSearch}
              style={{
                background: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '10px',
                padding: '16px',
                display: 'flex',
                gap: '10px'
              }}
            >
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  background: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  padding: '8px 14px'
                }}
              >
                <Search size={16} style={{ color: '#38bdf8' }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Query tasks, approved decisions, facts, or activity timeline using PostgreSQL GIN search..."
                  autoFocus
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#fff',
                    fontSize: '14px',
                    outline: 'none',
                    width: '100%'
                  }}
                />
              </div>

              <button
                type="submit"
                className="btn-primary"
                disabled={isSearching || !searchQuery.trim()}
                style={{ padding: '8px 20px', fontSize: '13px' }}
              >
                {isSearching ? 'Searching...' : 'Search'}
              </button>
            </form>

            {/* Results */}
            {hasSearched && (
              <div>
                <div style={{ fontSize: '13px', color: '#94a3b8', marginBottom: '12px' }}>
                  Found {searchResults.length} match(es) for "{searchQuery}"
                </div>

                {searchResults.length === 0 ? (
                  <div
                    style={{
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '10px',
                      padding: '40px 20px',
                      textAlign: 'center',
                      color: '#64748b'
                    }}
                  >
                    <Search size={28} style={{ opacity: 0.3, margin: '0 auto 12px' }} />
                    <p style={{ fontSize: '14px', color: '#94a3b8' }}>
                      No matching records found in this project.
                    </p>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {searchResults.map((item) => (
                      <div
                        key={`${item.type}-${item.id}`}
                        style={{
                          background: 'var(--bg-card)',
                          border: '1px solid var(--border-subtle)',
                          borderRadius: '8px',
                          padding: '14px 16px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span
                            style={{
                              fontSize: '10px',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              textTransform: 'uppercase',
                              fontWeight: 700,
                              background: 'rgba(255, 255, 255, 0.05)',
                              color: '#38bdf8'
                            }}
                          >
                            {item.type}
                          </span>
                          <h4 style={{ fontSize: '14px', fontWeight: 600, color: '#f8fafc' }}>
                            {item.title}
                          </h4>
                          {item.status && (
                            <span style={{ fontSize: '10px', color: '#94a3b8', opacity: 0.7 }}>
                              ({item.status})
                            </span>
                          )}
                        </div>

                        {item.snippet && (
                          <p style={{ fontSize: '12px', color: '#cbd5e1', lineHeight: 1.4 }}>
                            {item.snippet}
                          </p>
                        )}

                        <div style={{ fontSize: '11px', color: '#64748b' }}>
                          Indexed: {new Date(item.createdAt).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
