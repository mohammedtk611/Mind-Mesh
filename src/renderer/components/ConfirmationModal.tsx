import React from 'react';
import { useApp } from '../state/AppContext';
import { AlertCircle } from 'lucide-react';

export const ConfirmationModal: React.FC = () => {
  const { confirmModal, closeConfirmModal } = useApp();

  if (!confirmModal || !confirmModal.isOpen) return null;

  const handleConfirm = () => {
    const callback = confirmModal.onConfirm;
    closeConfirmModal();
    callback();
  };

  return (
    <div
      className="modal-overlay confirmation-modal-overlay"
      onClick={closeConfirmModal}
      role="dialog"
      aria-modal="true"
      style={{ zIndex: 9999 }}
    >
      <div className="modal-card" style={{ zIndex: 10000 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {confirmModal.isDanger && <AlertCircle size={20} style={{ color: '#f43f5e' }} />}
            <h2>{confirmModal.title}</h2>
          </div>
          <p>{confirmModal.description}</p>
        </div>

        <div className="modal-actions">
          <button className="btn-secondary" onClick={closeConfirmModal}>
            Cancel
          </button>
          <button
            className={confirmModal.isDanger ? 'btn-danger' : 'btn-primary'}
            onClick={handleConfirm}
            autoFocus
          >
            {confirmModal.confirmText}
          </button>
        </div>
      </div>
    </div>
  );
};
