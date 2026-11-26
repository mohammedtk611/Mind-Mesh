import React, { useState, useEffect } from 'react';
import { useApp } from '../../state/AppContext';
import {
  BookOpen,
  RefreshCw,
  Copy,
  Check,
  FileText,
  AlertTriangle,
  Code,
  CheckCircle2
} from 'lucide-react';

export const DocumentationViewer: React.FC = () => {
  const {
    activeProjectId,
    docStatus,
    refreshDocStatus,
    regenerateDocumentation,
    getDocumentationContent
  } = useApp();

  const [content, setContent] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRegenerating, setIsRegenerating] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'formatted' | 'raw'>('formatted');
  const [selectedSection, setSelectedSection] = useState<string>('all');
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const loadDoc = async () => {
    setIsLoading(true);
    try {
      await refreshDocStatus();
      const rawContent = await getDocumentationContent();
      setContent(rawContent || '# No documentation generated yet');
    } catch (err: any) {
      console.error('Failed to load documentation:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadDoc();
  }, [activeProjectId]);

  const handleRegenerate = async () => {
    setIsRegenerating(true);
    setActionMessage(null);
    try {
      const res = await regenerateDocumentation(activeProjectId);
      if (res.success) {
        setActionMessage(`Successfully regenerated documentation.md (${new Date(res.publishedAt).toLocaleTimeString()})`);
        await loadDoc();
      } else {
        setActionMessage('Regeneration failed. Check error logs.');
      }
    } catch (err: any) {
      setActionMessage(`Error: ${err.message || 'Unknown error'}`);
    } finally {
      setIsRegenerating(false);
    }
  };

  const handleCopy = () => {
    if (!content) return;
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Split content by main sections (## Section)
  const sections = React.useMemo(() => {
    if (!content) return [];
    const lines = content.split('\n');
    const result: Array<{ id: string; title: string; content: string }> = [];
    let currentTitle = 'Introduction';
    let currentLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('## ')) {
        if (currentLines.length > 0) {
          result.push({
            id: currentTitle.toLowerCase().replace(/[^a-z0-9]/g, '-'),
            title: currentTitle,
            content: currentLines.join('\n')
          });
        }
        currentTitle = line.replace('## ', '').trim();
        currentLines = [line];
      } else {
        currentLines.push(line);
      }
    }

    if (currentLines.length > 0) {
      result.push({
        id: currentTitle.toLowerCase().replace(/[^a-z0-9]/g, '-'),
        title: currentTitle,
        content: currentLines.join('\n')
      });
    }

    return result;
  }, [content]);

  const displayContent = React.useMemo(() => {
    if (selectedSection === 'all') return content;
    const found = sections.find((s) => s.id === selectedSection);
    return found ? found.content : content;
  }, [content, selectedSection, sections]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header Card */}
      <div
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '12px',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px' }}>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '10px',
                background: 'rgba(56, 189, 248, 0.12)',
                border: '1px solid rgba(56, 189, 248, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#38bdf8',
                flexShrink: 0
              }}
            >
              <BookOpen size={22} />
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                  Living Project Documentation
                </h3>
                <span
                  style={{
                    fontSize: '11px',
                    fontFamily: 'monospace',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid var(--border-subtle)',
                    color: '#94a3b8'
                  }}
                >
                  documentation.md
                </span>

                {docStatus?.isUpToDate ? (
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '11px',
                      padding: '2px 8px',
                      borderRadius: '12px',
                      background: 'rgba(16, 185, 129, 0.15)',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                      color: '#34d399',
                      fontWeight: 600
                    }}
                  >
                    <CheckCircle2 size={12} />
                    Synchronized
                  </span>
                ) : (
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '11px',
                      padding: '2px 8px',
                      borderRadius: '12px',
                      background: 'rgba(245, 158, 11, 0.15)',
                      border: '1px solid rgba(245, 158, 11, 0.3)',
                      color: '#fbbf24',
                      fontWeight: 600
                    }}
                  >
                    <AlertTriangle size={12} />
                    Pending Sync ({docStatus?.pendingRevisionsCount || 0})
                  </span>
                )}
              </div>

              <p style={{ fontSize: '13px', color: '#94a3b8', marginTop: '6px', lineHeight: 1.4, maxWidth: '750px' }}>
                MindMesh maintains an authoritative, human-readable <code>documentation.md</code> file at the project root.
                It is deterministically derived from SQLite events and contains full architecture details, audit trails, decisions, and verified outcomes.
              </p>

              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginTop: '8px', fontSize: '12px', color: '#64748b' }}>
                <span>
                  Last published:{' '}
                  <strong style={{ color: '#cbd5e1' }}>
                    {docStatus?.lastGeneratedAt ? new Date(docStatus.lastGeneratedAt).toLocaleString() : 'Never'}
                  </strong>
                </span>
                <span>•</span>
                <span>
                  Storage:{' '}
                  <strong style={{ color: '#cbd5e1' }}>Authoritative SQLite 3 + Safe Atomic Markdown Export</strong>
                </span>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              onClick={() => setViewMode(viewMode === 'formatted' ? 'raw' : 'formatted')}
              className="btn-secondary"
              style={{ padding: '8px 14px', fontSize: '12px', gap: '6px' }}
              title="Toggle between formatted view and raw Markdown"
            >
              {viewMode === 'formatted' ? <Code size={14} /> : <FileText size={14} />}
              <span>{viewMode === 'formatted' ? 'Raw Code' : 'Formatted'}</span>
            </button>

            <button
              onClick={handleCopy}
              className="btn-secondary"
              style={{ padding: '8px 14px', fontSize: '12px', gap: '6px' }}
            >
              {copied ? <Check size={14} style={{ color: '#34d399' }} /> : <Copy size={14} />}
              <span>{copied ? 'Copied!' : 'Copy Markdown'}</span>
            </button>

            <button
              onClick={handleRegenerate}
              disabled={isRegenerating}
              className="btn-primary"
              style={{ padding: '8px 16px', fontSize: '12px', gap: '6px' }}
            >
              <RefreshCw size={14} className={isRegenerating ? 'spin' : ''} />
              <span>{isRegenerating ? 'Regenerating...' : 'Regenerate Now'}</span>
            </button>
          </div>
        </div>

        {actionMessage && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: '6px',
              background: 'rgba(56, 189, 248, 0.1)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              fontSize: '12px',
              color: '#38bdf8'
            }}
          >
            {actionMessage}
          </div>
        )}

        {/* Section Quick Filter Chips */}
        {sections.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', paddingTop: '10px', borderTop: '1px solid var(--border-subtle)' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', marginRight: '4px' }}>
              Jump to Section:
            </span>
            <button
              onClick={() => setSelectedSection('all')}
              style={{
                fontSize: '11px',
                padding: '3px 10px',
                borderRadius: '6px',
                cursor: 'pointer',
                background: selectedSection === 'all' ? 'rgba(56, 189, 248, 0.2)' : 'rgba(255, 255, 255, 0.04)',
                border: selectedSection === 'all' ? '1px solid #38bdf8' : '1px solid var(--border-subtle)',
                color: selectedSection === 'all' ? '#38bdf8' : '#94a3b8'
              }}
            >
              All 20 Sections
            </button>
            {sections.slice(0, 10).map((sec) => (
              <button
                key={sec.id}
                onClick={() => setSelectedSection(sec.id)}
                style={{
                  fontSize: '11px',
                  padding: '3px 10px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  background: selectedSection === sec.id ? 'rgba(56, 189, 248, 0.2)' : 'rgba(255, 255, 255, 0.04)',
                  border: selectedSection === sec.id ? '1px solid #38bdf8' : '1px solid var(--border-subtle)',
                  color: selectedSection === sec.id ? '#38bdf8' : '#94a3b8',
                  maxWidth: '180px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
                title={sec.title}
              >
                {sec.title}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Viewer Box */}
      <div
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '12px',
          padding: '24px',
          minHeight: '400px'
        }}
      >
        {isLoading ? (
          <div style={{ textAlign: 'center', padding: '60px 20px', color: '#64748b' }}>
            <RefreshCw size={24} className="spin" style={{ margin: '0 auto 12px', color: '#38bdf8' }} />
            <p style={{ fontSize: '13px', color: '#94a3b8' }}>Reading documentation.md...</p>
          </div>
        ) : viewMode === 'raw' ? (
          <pre
            style={{
              margin: 0,
              padding: '16px',
              background: '#090d16',
              borderRadius: '8px',
              border: '1px solid var(--border-subtle)',
              color: '#cbd5e1',
              fontFamily: 'Consolas, Monaco, monospace',
              fontSize: '12px',
              lineHeight: 1.6,
              overflowX: 'auto',
              whiteSpace: 'pre-wrap'
            }}
          >
            {displayContent}
          </pre>
        ) : (
          <div className="markdown-body" style={{ color: '#cbd5e1', lineHeight: 1.6, fontSize: '14px' }}>
            {renderMarkdown(displayContent)}
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * Lightweight, clean Markdown renderer for documentation.md
 */
function renderMarkdown(md: string): React.ReactNode {
  if (!md) return null;
  const lines = md.split('\n');
  const elements: React.ReactNode[] = [];
  let inCodeBlock = false;
  let codeBuffer: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Code blocks
    if (line.startsWith('```')) {
      if (inCodeBlock) {
        elements.push(
          <pre
            key={`code-${i}`}
            style={{
              background: '#0b1120',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              borderRadius: '8px',
              padding: '12px 16px',
              fontSize: '12px',
              fontFamily: 'Consolas, Monaco, monospace',
              color: '#38bdf8',
              overflowX: 'auto',
              margin: '12px 0'
            }}
          >
            <code>{codeBuffer.join('\n')}</code>
          </pre>
        );
        codeBuffer = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBuffer.push(line);
      continue;
    }

    // Headings
    if (line.startsWith('# ')) {
      elements.push(
        <h1
          key={`h1-${i}`}
          style={{
            fontSize: '22px',
            fontWeight: 700,
            color: '#f8fafc',
            borderBottom: '1px solid var(--border-subtle)',
            paddingBottom: '8px',
            marginTop: '24px',
            marginBottom: '14px'
          }}
        >
          {line.replace('# ', '')}
        </h1>
      );
      continue;
    }

    if (line.startsWith('## ')) {
      elements.push(
        <h2
          key={`h2-${i}`}
          style={{
            fontSize: '18px',
            fontWeight: 600,
            color: '#38bdf8',
            marginTop: '20px',
            marginBottom: '10px',
            borderBottom: '1px solid rgba(56, 189, 248, 0.15)',
            paddingBottom: '6px'
          }}
        >
          {line.replace('## ', '')}
        </h2>
      );
      continue;
    }

    if (line.startsWith('### ')) {
      elements.push(
        <h3
          key={`h3-${i}`}
          style={{
            fontSize: '15px',
            fontWeight: 600,
            color: '#f1f5f9',
            marginTop: '16px',
            marginBottom: '8px'
          }}
        >
          {line.replace('### ', '')}
        </h3>
      );
      continue;
    }

    // Blockquotes
    if (line.startsWith('> ')) {
      elements.push(
        <div
          key={`quote-${i}`}
          style={{
            borderLeft: '3px solid #38bdf8',
            paddingLeft: '12px',
            margin: '10px 0',
            color: '#94a3b8',
            fontStyle: 'italic',
            background: 'rgba(56, 189, 248, 0.05)',
            padding: '8px 12px',
            borderRadius: '0 6px 6px 0'
          }}
        >
          {line.replace('> ', '')}
        </div>
      );
      continue;
    }

    // Bullet points
    if (line.startsWith('- ') || line.startsWith('* ')) {
      elements.push(
        <div
          key={`li-${i}`}
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
            marginLeft: '8px',
            marginBottom: '4px'
          }}
        >
          <span style={{ color: '#38bdf8', fontSize: '16px', lineHeight: 1 }}>•</span>
          <span style={{ color: '#cbd5e1' }}>{renderInlineFormatting(line.slice(2))}</span>
        </div>
      );
      continue;
    }

    // Numbered lists
    if (/^\d+\.\s/.test(line)) {
      const match = line.match(/^(\d+\.)\s(.*)$/);
      if (match) {
        elements.push(
          <div
            key={`num-${i}`}
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              marginLeft: '8px',
              marginBottom: '4px'
            }}
          >
            <span style={{ color: '#38bdf8', fontWeight: 600, fontSize: '12px' }}>{match[1]}</span>
            <span style={{ color: '#cbd5e1' }}>{renderInlineFormatting(match[2])}</span>
          </div>
        );
        continue;
      }
    }

    // Empty lines
    if (!line.trim()) {
      elements.push(<div key={`sp-${i}`} style={{ height: '8px' }} />);
      continue;
    }

    // Table rows (simple rendering)
    if (line.startsWith('|')) {
      if (line.includes('---')) continue; // skip table divider
      const cells = line.split('|').filter((c) => c.trim().length > 0);
      elements.push(
        <div
          key={`row-${i}`}
          style={{
            display: 'flex',
            gap: '12px',
            background: 'rgba(255, 255, 255, 0.02)',
            padding: '6px 12px',
            borderRadius: '4px',
            margin: '2px 0',
            fontSize: '12px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.04)'
          }}
        >
          {cells.map((c, idx) => (
            <div key={idx} style={{ flex: 1, color: idx === 0 ? '#38bdf8' : '#cbd5e1' }}>
              {renderInlineFormatting(c.trim())}
            </div>
          ))}
        </div>
      );
      continue;
    }

    // Normal paragraph
    elements.push(
      <p key={`p-${i}`} style={{ margin: '8px 0', color: '#cbd5e1' }}>
        {renderInlineFormatting(line)}
      </p>
    );
  }

  return <div>{elements}</div>;
}

function renderInlineFormatting(text: string): React.ReactNode {
  // Bold **text**
  const parts = text.split(/(\*\*.*?\*\*|`.*?`)/g);
  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={index} style={{ color: '#f8fafc', fontWeight: 600 }}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={index}
          style={{
            fontFamily: 'Consolas, Monaco, monospace',
            fontSize: '11px',
            background: 'rgba(255, 255, 255, 0.08)',
            padding: '2px 5px',
            borderRadius: '4px',
            color: '#38bdf8'
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}
