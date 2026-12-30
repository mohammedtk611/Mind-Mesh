import React, { useState, useEffect } from 'react';
import { useApp } from '../state/AppContext';
import { FolderPlus, Edit3 } from 'lucide-react';

export const ProjectModal: React.FC = () => {
  const { projectModal, closeProjectModal, createProject, renameProject } = useApp();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [goal, setGoal] = useState('');

  useEffect(() => {
    if (projectModal?.isOpen) {
      setName(projectModal.initialName || '');
      setDescription('');
      setGoal('');
    }
  }, [projectModal]);

  if (!projectModal || !projectModal.isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;

    if (projectModal.mode === 'create') {
      createProject(trimmed, description.trim() || undefined, goal.trim() || undefined);
    } else if (projectModal.mode === 'rename' && projectModal.projectId) {
      renameProject(projectModal.projectId, trimmed);
    }

    closeProjectModal();
  };

  return (
    <div
      className="modal-overlay project-modal-overlay"
      onClick={closeProjectModal}
      role="dialog"
      aria-modal="true"
      style={{ zIndex: 6000 }}
    >
      <div className="modal-card" style={{ zIndex: 6001 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {projectModal.mode === 'create' ? (
              <FolderPlus size={18} style={{ color: '#3b82f6' }} />
            ) : (
              <Edit3 size={18} style={{ color: '#3b82f6' }} />
            )}
            <h2>{projectModal.mode === 'create' ? 'Create New Project' : 'Rename Project'}</h2>
          </div>
          <p>
            {projectModal.mode === 'create'
              ? 'Define your workspace project name and optional goal to ground AI planning and context.'
              : 'Enter a new name for this project.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <input
            className="modal-input"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name..."
            autoFocus
            maxLength={60}
          />

          {projectModal.mode === 'create' && (
            <>
              <input
                className="modal-input"
                type="text"
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Project goal (optional — grounds context retrieval)..."
                maxLength={200}
              />
              <textarea
                className="modal-input"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief description (optional)..."
                rows={2}
                maxLength={400}
                style={{ resize: 'vertical' }}
              />
            </>
          )}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={closeProjectModal}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={!name.trim()}>
              {projectModal.mode === 'create' ? 'Create Project' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
