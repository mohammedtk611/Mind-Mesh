import React, { useEffect, useRef } from 'react';
import { useApp } from '../state/AppContext';
import { ProviderId, PaneBounds } from '../../shared/types';
import { PROVIDERS, PROVIDER_LIST } from '../../shared/constants';
import { PaneToolbar } from './PaneToolbar';
import {
  Bot,
  ExternalLink,
  RotateCw,
  AlertTriangle,
  Plus,
  Sparkles,
  ShieldCheck
} from 'lucide-react';

export const PaneWorkspace: React.FC = () => {
  const {
    activeProject,
    paneStatuses,
    reloadPane,
    openExternalUrl,
    isSidebarCollapsed,
    isActivityPanelOpen,
    toggleProvider,
    isAssistantPickerOpen,
    projectModal,
    confirmModal,
    activeView
  } = useApp();

  const containerRef = useRef<HTMLDivElement>(null);
  const slotRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const selectedProviders = activeProject?.selectedProviders || [];
  const isAnyModalOpen = Boolean(
    isAssistantPickerOpen || projectModal?.isOpen || confirmModal?.isOpen || activeView === 'memory'
  );

  // Coordinate sync function
  const syncLayoutBounds = () => {
    const api = window.mindmeshApi;
    if (!api) return;

    // When an assistant picker, memory tab, or any modal is open, detach native views so they don't occlude the UI
    if (isAnyModalOpen) {
      api.updatePaneLayout({} as Record<ProviderId, PaneBounds>);
      return;
    }

    const boundsMap: Record<string, PaneBounds> = {};

    for (const providerId of selectedProviders) {
      const slotEl = slotRefs.current[providerId];
      if (slotEl) {
        const rect = slotEl.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          boundsMap[providerId] = {
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height)
          };
        }
      }
    }

    api.updatePaneLayout(boundsMap as Record<ProviderId, PaneBounds>);
  };

  // Sync on mount, selected providers change, sidebar toggle, activity panel toggle, view change, or modal open/close
  useEffect(() => {
    requestAnimationFrame(syncLayoutBounds);
    const timer = setTimeout(syncLayoutBounds, 100);

    return () => {
      clearTimeout(timer);
      window.mindmeshApi?.updatePaneLayout({} as Record<ProviderId, PaneBounds>);
    };
  }, [selectedProviders, isSidebarCollapsed, isActivityPanelOpen, isAnyModalOpen, activeView]);

  // Attach ResizeObserver to container
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(() => {
      requestAnimationFrame(syncLayoutBounds);
    });

    observer.observe(container);
    window.addEventListener('resize', syncLayoutBounds);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', syncLayoutBounds);
      window.mindmeshApi?.updatePaneLayout({} as Record<ProviderId, PaneBounds>);
    };
  }, [selectedProviders, isAnyModalOpen]);

  // Initial Blank State: Let user choose from the 12 assistants
  if (selectedProviders.length === 0) {
    return (
      <div
        className="workspace-container"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'flex-start',
          padding: '40px 24px',
          overflowY: 'auto'
        }}
      >
        <div style={{ textAlign: 'center', maxWidth: '640px', marginBottom: '32px' }}>
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              background: 'linear-gradient(135deg, #3b82f6, #6366f1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px',
              color: 'white',
              boxShadow: '0 8px 24px rgba(59, 130, 246, 0.3)'
            }}
          >
            <Sparkles size={24} />
          </div>
          <h2 style={{ fontSize: '22px', fontWeight: 700, color: '#f8fafc', marginBottom: '8px', letterSpacing: '-0.02em' }}>
            Choose Your AI Assistants
          </h2>
          <p style={{ fontSize: '14px', color: '#94a3b8', lineHeight: 1.6 }}>
            Select up to 3 conversational assistants to launch side-by-side in your project. Each assistant runs in an isolated, secure session.
          </p>
        </div>

        {/* 12 LLMs Grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
            gap: '16px',
            width: '100%',
            maxWidth: '1100px',
            paddingBottom: '40px'
          }}
        >
          {PROVIDER_LIST.map((provider) => (
            <div
              key={provider.id}
              onClick={() => toggleProvider(provider.id)}
              style={{
                background: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '12px',
                padding: '18px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '14px',
                transition: 'all 0.15s ease',
                position: 'relative',
                zIndex: 1
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = provider.badgeColor;
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.boxShadow = `0 8px 24px rgba(0, 0, 0, 0.4), 0 0 16px ${provider.badgeColor}22`;
                e.currentTarget.style.zIndex = '5';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'var(--border-subtle)';
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.boxShadow = 'none';
                e.currentTarget.style.zIndex = '1';
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span
                      style={{
                        width: '10px',
                        height: '10px',
                        borderRadius: '50%',
                        backgroundColor: provider.badgeColor,
                        boxShadow: `0 0 8px ${provider.badgeColor}`
                      }}
                    />
                    <h3 style={{ fontSize: '15px', fontWeight: 600, color: '#f8fafc' }}>
                      {provider.name}
                    </h3>
                  </div>
                  <span
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: '#94a3b8',
                      borderRadius: '6px',
                      padding: '4px 8px',
                      fontSize: '11px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px'
                    }}
                  >
                    <Plus size={12} />
                    <span>Open</span>
                  </span>
                </div>

                <div
                  style={{
                    display: 'inline-block',
                    fontSize: '11px',
                    color: provider.badgeColor,
                    background: 'rgba(255, 255, 255, 0.04)',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    marginBottom: '8px',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    fontWeight: 500
                  }}
                >
                  {provider.defaultRole}
                </div>

                <p style={{ fontSize: '12px', color: '#94a3b8', lineHeight: 1.5 }}>
                  {provider.description}
                </p>
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  borderTop: '1px solid rgba(255, 255, 255, 0.05)',
                  paddingTop: '10px',
                  fontSize: '11px',
                  color: '#64748b'
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <ShieldCheck size={12} style={{ color: '#10b981' }} />
                  <span>Isolated Session</span>
                </span>
                <span style={{ color: '#38bdf8', fontWeight: 500 }}>
                  Launch Pane →
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Active Panes Grid (1, 2, or 3 columns)
  return (
    <div className="workspace-container" ref={containerRef}>
      <div className="panes-grid">
        {selectedProviders.map((providerId) => {
          const config = PROVIDERS[providerId];
          if (!config) return null;
          const status = paneStatuses[providerId];

          return (
            <div key={providerId} className="pane-column" id={`column-${providerId}`}>
              <PaneToolbar providerId={providerId} />
              <div
                className="pane-slot"
                id={`slot-${providerId}`}
                ref={(el) => {
                  slotRefs.current[providerId] = el;
                }}
              >
                {/* Background placeholder while WebContentsView positions or loads */}
                <div className="pane-placeholder">
                  <Bot size={28} style={{ opacity: 0.3, color: config.badgeColor }} />
                  <span>Connecting to {config.name}...</span>
                </div>

                {/* Compatibility / Error State Fallback Card */}
                {status?.error && (
                  <div className="pane-error-card">
                    <AlertTriangle size={36} style={{ color: '#f43f5e' }} />
                    <div>
                      <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '6px' }}>
                        Embedded Connection Limitation
                      </h3>
                      <p style={{ fontSize: '12px', color: '#94a3b8', lineHeight: 1.5 }}>
                        {config.name} encountered a load issue ({status.error}). Some provider services or authentication challenges may require direct browser interaction.
                      </p>
                    </div>

                    <div style={{ display: 'flex', gap: '10px' }}>
                      <button
                        className="btn-secondary"
                        onClick={() => reloadPane(providerId)}
                        style={{ fontSize: '12px', padding: '6px 12px' }}
                      >
                        <RotateCw size={13} />
                        <span>Retry</span>
                      </button>
                      <button
                        className="btn-primary"
                        onClick={() => openExternalUrl(status.currentUrl || config.url)}
                        style={{ fontSize: '12px', padding: '6px 12px' }}
                      >
                        <ExternalLink size={13} />
                        <span>Open in Browser</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
