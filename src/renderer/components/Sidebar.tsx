import React from 'react';
import { useApp } from '../state/AppContext';
import {
  FolderPlus,
  Folder,
  FolderOpen,
  Edit2,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ShieldCheck
} from 'lucide-react';

export const Sidebar: React.FC = () => {
  const {
    projects,
    activeProjectId,
    setActiveProject,
    isSidebarCollapsed,
    toggleSidebar,
    openProjectModal,
    openConfirmModal,
    deleteProject
  } = useApp();

  const handleDelete = (e: React.MouseEvent, id: string, name: string) => {
    e.stopPropagation();
    if (projects.length <= 1) {
      alert('You must have at least one project in your workspace.');
      return;
    }

    openConfirmModal({
      title: 'Delete Project',
      description: `Are you sure you want to delete "${name}"? This action cannot be undone.`,
      confirmText: 'Delete Project',
      isDanger: true,
      onConfirm: () => {
        deleteProject(id);
      }
    });
  };

  const handleRename = (e: React.MouseEvent, id: string, currentName: string) => {
    e.stopPropagation();
    openProjectModal('rename', id, currentName);
  };

  return (
    <aside className={`sidebar ${isSidebarCollapsed ? 'collapsed' : ''}`} aria-label="Project Sidebar">
      <div className="sidebar-header">
        {!isSidebarCollapsed && (
          <div className="brand-badge">
            <div className="brand-icon">M</div>
            <div className="brand-text">
              <h1>MindMesh</h1>
              <p>Multi-LLM Workspace</p>
            </div>
          </div>
        )}
        <button
          className="btn-icon"
          onClick={toggleSidebar}
          title={isSidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          aria-label={isSidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
        >
          {isSidebarCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>

      <div className="sidebar-content">
        <div className="sidebar-section-title">
          {!isSidebarCollapsed && <span>Projects ({projects.length})</span>}
          <button
            className="btn-icon"
            onClick={() => openProjectModal('create')}
            title="Create New Project"
            aria-label="Create New Project"
          >
            <FolderPlus size={16} />
          </button>
        </div>

        <div className="project-list" role="list">
          {projects.map((proj) => {
            const isActive = proj.id === activeProjectId;
            return (
              <div
                key={proj.id}
                className={`project-item ${isActive ? 'active' : ''}`}
                onClick={() => setActiveProject(proj.id)}
                role="listitem"
                title={proj.name}
              >
                <div className="project-info">
                  {isActive ? (
                    <FolderOpen size={16} className="text-blue-400" />
                  ) : (
                    <Folder size={16} />
                  )}
                  {!isSidebarCollapsed && (
                    <span className="project-name">{proj.name}</span>
                  )}
                </div>

                {!isSidebarCollapsed && (
                  <div className="project-actions">
                    <button
                      className="btn-icon"
                      onClick={(e) => handleRename(e, proj.id, proj.name)}
                      title="Rename project"
                      aria-label="Rename project"
                    >
                      <Edit2 size={12} />
                    </button>
                    {projects.length > 1 && (
                      <button
                        className="btn-icon"
                        onClick={(e) => handleDelete(e, proj.id, proj.name)}
                        title="Delete project"
                        aria-label="Delete project"
                      >
                        <Trash2 size={12} className="text-rose-400" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="sidebar-footer">
        {!isSidebarCollapsed ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <ShieldCheck size={14} style={{ color: '#10b981' }} />
              <span>Isolated Sessions</span>
            </div>
            <span style={{ fontSize: '10px' }}>v1.0</span>
          </>
        ) : (
          <span title="Isolated Sessions Active" style={{ margin: 'auto', display: 'flex' }}>
            <ShieldCheck size={14} style={{ color: '#10b981' }} />
          </span>
        )}
      </div>
    </aside>
  );
};
