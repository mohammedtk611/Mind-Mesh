import React, { useState } from 'react';
import { useApp } from '../state/AppContext';
import { PROVIDER_LIST } from '../../shared/constants';
import { ProviderId } from '../../shared/types';
import {
  X,
  Search,
  Check,
  Plus,
  Shield,
  Sparkles
} from 'lucide-react';

export const AssistantPickerModal: React.FC = () => {
  const {
    isAssistantPickerOpen,
    closeAssistantPicker,
    activeProject,
    toggleProvider
  } = useApp();

  const [searchTerm, setSearchTerm] = useState('');

  if (!isAssistantPickerOpen) return null;

  const selectedSet = new Set(activeProject?.selectedProviders || []);

  const filteredProviders = PROVIDER_LIST.filter((p) => {
    const term = searchTerm.toLowerCase();
    return (
      p.name.toLowerCase().includes(term) ||
      p.defaultRole.toLowerCase().includes(term) ||
      p.description.toLowerCase().includes(term)
    );
  });

  const handleToggle = (id: ProviderId) => {
    toggleProvider(id);
  };

  return (
    <div
      className="modal-overlay assistant-picker-overlay"
      onClick={closeAssistantPicker}
      role="dialog"
      aria-modal="true"
      style={{ zIndex: 7000 }}
    >
      <div
        className="modal-card assistant-picker-card"
        style={{
          width: '740px',
          maxWidth: '92vw',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          zIndex: 7001
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'rgba(59, 130, 246, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#60a5fa' }}>
              <Sparkles size={18} />
            </div>
            <div>
              <h2 style={{ fontSize: '16px', fontWeight: 600 }}>Choose AI Assistants</h2>
              <p style={{ fontSize: '12px', color: '#94a3b8' }}>
                Select up to 3 assistants to run side-by-side ({selectedSet.size}/3 active)
              </p>
            </div>
          </div>
          <button className="btn-icon" onClick={closeAssistantPicker} aria-label="Close dialog">
            <X size={16} />
          </button>
        </div>

        {/* Search Bar */}
        <div style={{ position: 'relative', marginTop: '14px' }}>
          <Search size={16} style={{ position: 'absolute', left: '12px', top: '12px', color: '#64748b' }} />
          <input
            className="modal-input"
            type="text"
            placeholder="Search by assistant name, role, or capability (e.g. Perplexity, Grok, DeepSeek)..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{ paddingLeft: '38px', fontSize: '13px' }}
            autoFocus
          />
        </div>

        {/* Assistants Grid */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))',
            gap: '12px',
            padding: '12px 2px',
            marginTop: '8px'
          }}
        >
          {filteredProviders.map((provider) => {
            const isSelected = selectedSet.has(provider.id);
            return (
              <div
                key={provider.id}
                onClick={() => handleToggle(provider.id)}
                style={{
                  background: isSelected ? 'var(--bg-card)' : 'var(--bg-app)',
                  border: isSelected ? `1.5px solid ${provider.badgeColor}` : '1px solid var(--border-subtle)',
                  borderRadius: '10px',
                  padding: '14px',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '10px',
                  transition: 'all 0.15s ease',
                  boxShadow: isSelected ? `0 4px 16px ${provider.badgeColor}22` : 'none'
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
                      <span style={{ fontSize: '14px', fontWeight: 600, color: '#f8fafc' }}>
                        {provider.name}
                      </span>
                    </div>
                    {isSelected ? (
                      <span
                        style={{
                          background: provider.badgeColor,
                          color: '#fff',
                          borderRadius: '50%',
                          width: '18px',
                          height: '18px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center'
                        }}
                      >
                        <Check size={12} />
                      </span>
                    ) : (
                      <span
                        style={{
                          background: 'rgba(255, 255, 255, 0.05)',
                          borderRadius: '50%',
                          width: '18px',
                          height: '18px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: '#64748b'
                        }}
                      >
                        <Plus size={12} />
                      </span>
                    )}
                  </div>

                  <span
                    style={{
                      display: 'inline-block',
                      fontSize: '10px',
                      color: '#94a3b8',
                      background: 'rgba(255, 255, 255, 0.04)',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      marginBottom: '6px',
                      border: '1px solid rgba(255, 255, 255, 0.05)'
                    }}
                  >
                    {provider.defaultRole}
                  </span>

                  <p style={{ fontSize: '11px', color: '#64748b', lineHeight: 1.4 }}>
                    {provider.description}
                  </p>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '10px',
                    color: '#64748b',
                    borderTop: '1px solid rgba(255, 255, 255, 0.05)',
                    paddingTop: '8px'
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <Shield size={10} style={{ color: '#10b981' }} />
                    <span>Isolated</span>
                  </span>
                  <span
                    style={{
                      color: isSelected ? provider.badgeColor : '#94a3b8',
                      fontWeight: 500
                    }}
                  >
                    {isSelected ? 'Active in Pane' : '+ Add'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--border-subtle)', paddingTop: '14px', marginTop: '4px' }}>
          <span style={{ fontSize: '12px', color: '#64748b' }}>
            {selectedSet.size === 0
              ? 'Select at least one assistant to launch panes.'
              : `${selectedSet.size} of 3 active panes`}
          </span>
          <button className="btn-primary" onClick={closeAssistantPicker} style={{ padding: '6px 18px', fontSize: '13px' }}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
