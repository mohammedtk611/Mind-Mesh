import React from 'react';
import { ProviderId } from '../../shared/types';
import { PROVIDERS } from '../../shared/constants';
import { useApp } from '../state/AppContext';
import {
  RotateCw,
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  LogOut,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  X
} from 'lucide-react';

interface PaneToolbarProps {
  providerId: ProviderId;
}

export const PaneToolbar: React.FC<PaneToolbarProps> = ({ providerId }) => {
  const {
    paneStatuses,
    reloadPane,
    goBackPane,
    goForwardPane,
    clearPaneSession,
    openExternalUrl,
    openConfirmModal,
    removeProvider
  } = useApp();

  const config = PROVIDERS[providerId];
  const status = paneStatuses[providerId];

  const handleClearSession = () => {
    openConfirmModal({
      title: `Clear ${config.name} Session`,
      description: `This will log you out of ${config.name} and clear isolated session cookies. Your sessions in other assistants will remain completely untouched.`,
      confirmText: 'Clear Session & Logout',
      isDanger: true,
      onConfirm: async () => {
        await clearPaneSession(providerId);
      }
    });
  };

  return (
    <div className="pane-toolbar" role="toolbar" aria-label={`${config.name} toolbar`}>
      <div className="pane-toolbar-left">
        <div className="provider-badge">
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: config.badgeColor
            }}
          />
          <span>{config.name}</span>
        </div>
        <span className="role-tag">{config.defaultRole}</span>

        {/* Live Loading / Status Indicator */}
        <div style={{ display: 'flex', alignItems: 'center', marginLeft: '6px' }}>
          {status?.loading ? (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11px',
                color: '#38bdf8'
              }}
            >
              <Loader2 size={13} className="spinner" />
              <span>Loading...</span>
            </span>
          ) : status?.error ? (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11px',
                color: '#f43f5e'
              }}
              title={status.error}
            >
              <AlertTriangle size={13} />
              <span>Issue</span>
            </span>
          ) : (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11px',
                color: '#10b981'
              }}
              title="Assistant session ready"
            >
              <CheckCircle2 size={13} />
            </span>
          )}
        </div>
      </div>

      <div className="pane-toolbar-right">
        {/* Navigation Controls */}
        <button
          className="btn-icon"
          onClick={() => goBackPane(providerId)}
          disabled={!status?.canGoBack}
          style={{ opacity: status?.canGoBack ? 1 : 0.4 }}
          title="Back"
          aria-label="Back"
        >
          <ArrowLeft size={14} />
        </button>
        <button
          className="btn-icon"
          onClick={() => goForwardPane(providerId)}
          disabled={!status?.canGoForward}
          style={{ opacity: status?.canGoForward ? 1 : 0.4 }}
          title="Forward"
          aria-label="Forward"
        >
          <ArrowRight size={14} />
        </button>
        <button
          className="btn-icon"
          onClick={() => reloadPane(providerId)}
          title="Reload Assistant"
          aria-label="Reload Assistant"
        >
          <RotateCw size={14} />
        </button>

        {/* Open in default browser */}
        <button
          className="btn-icon"
          onClick={() => openExternalUrl(status?.currentUrl || config.url)}
          title={`Open ${config.name} in default browser`}
          aria-label={`Open ${config.name} in default browser`}
        >
          <ExternalLink size={14} />
        </button>

        {/* Clear session / logout */}
        <button
          className="btn-icon"
          onClick={handleClearSession}
          title={`Clear isolated session for ${config.name}`}
          aria-label={`Clear session for ${config.name}`}
          style={{ color: '#fda4af' }}
        >
          <LogOut size={14} />
        </button>

        {/* Close Pane */}
        <button
          className="btn-icon"
          onClick={() => removeProvider(providerId)}
          title={`Close ${config.name} pane`}
          aria-label={`Close ${config.name} pane`}
          style={{ color: '#94a3b8', marginLeft: '4px' }}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
};
