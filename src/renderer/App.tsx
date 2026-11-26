import React from 'react';
import { AppProvider, useApp } from './state/AppContext';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { PaneWorkspace } from './components/PaneWorkspace';
import { MemoryWorkspace } from './components/memory/MemoryWorkspace';
import { ActivityPanel } from './components/ActivityPanel';
import { ConfirmationModal } from './components/ConfirmationModal';
import { ProjectModal } from './components/ProjectModal';
import { AssistantPickerModal } from './components/AssistantPickerModal';

const MainContent: React.FC = () => {
  const { activeView } = useApp();

  return (
    <div className="main-wrapper">
      <Topbar />
      <div style={{ display: activeView === 'workspace' ? 'flex' : 'none', flex: 1, height: 'calc(100% - 56px)', overflow: 'hidden' }}>
        <PaneWorkspace />
      </div>
      <div style={{ display: activeView === 'memory' ? 'flex' : 'none', flex: 1, height: 'calc(100% - 56px)', overflow: 'hidden' }}>
        <MemoryWorkspace />
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AppProvider>
      <div className="app-container">
        {/* Project Navigation Sidebar */}
        <Sidebar />

        {/* Main Work Area (Panes or Project Memory) */}
        <MainContent />

        {/* Collapsible Activity Panel */}
        <ActivityPanel />

        {/* Accessible Dialogs & Pickers */}
        <ConfirmationModal />
        <ProjectModal />
        <AssistantPickerModal />
      </div>
    </AppProvider>
  );
};

export default App;

