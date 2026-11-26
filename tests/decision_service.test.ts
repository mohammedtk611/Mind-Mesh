import { describe, it, expect, vi } from 'vitest';
import { DecisionService } from '../src/main/services/decisionService';

describe('DecisionService - Proposal vs Approved Truth State Machine', () => {
  it('creates proposals in proposed status by default and records an event', async () => {
    const mockDb: any = {
      query: vi.fn(),
      withTransaction: vi.fn().mockImplementation(async (cb) => {
        const client = {
          query: vi.fn().mockResolvedValue({
            rows: [
              {
                id: 'dec-1',
                project_id: 'proj-1',
                title: 'Use PostgreSQL',
                description: 'For relational memory',
                status: 'proposed',
                proposed_by_type: 'assistant',
                proposed_by_id: null,
                rationale: 'ACID guarantees and joins',
                evidence: {},
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                approved_at: null,
                supersedes_decision_id: null
              }
            ]
          })
        };
        return cb(client);
      })
    };

    const mockEventService: any = {
      recordEvent: vi.fn().mockResolvedValue({ id: 'evt-1' })
    };

    const decisionService = new DecisionService(mockDb, mockEventService);

    const decision = await decisionService.proposeDecision({
      projectId: 'proj-1',
      title: 'Use PostgreSQL',
      description: 'For relational memory',
      proposedByType: 'assistant',
      rationale: 'ACID guarantees and joins'
    });

    expect(decision.status).toBe('proposed');
    expect(decision.approvedAt).toBeNull();
    expect(mockEventService.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'decision_proposed'
      }),
      expect.anything()
    );
  });

  it('approves a proposal, sets approved_at, and records a decision_approved event', async () => {
    const mockDb: any = {
      query: vi.fn(),
      withTransaction: vi.fn().mockImplementation(async (cb) => {
        const client = {
          query: vi.fn().mockResolvedValue({
            rows: [
              {
                id: 'dec-1',
                project_id: 'proj-1',
                title: 'Use PostgreSQL',
                description: 'For relational memory',
                status: 'approved',
                proposed_by_type: 'assistant',
                proposed_by_id: null,
                rationale: 'Verified ACID requirements',
                evidence: {},
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                approved_at: new Date().toISOString(),
                supersedes_decision_id: null
              }
            ]
          })
        };
        return cb(client);
      })
    };

    const mockEventService: any = {
      recordEvent: vi.fn().mockResolvedValue({ id: 'evt-2' })
    };

    const decisionService = new DecisionService(mockDb, mockEventService);

    const decision = await decisionService.updateDecisionStatus(
      'dec-1',
      'approved',
      'Verified ACID requirements'
    );

    expect(decision.status).toBe('approved');
    expect(decision.approvedAt).toBeDefined();
    expect(mockEventService.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'decision_approved'
      }),
      expect.anything()
    );
  });

  it('rejects a proposal and records decision_rejected event', async () => {
    const mockDb: any = {
      query: vi.fn(),
      withTransaction: vi.fn().mockImplementation(async (cb) => {
        const client = {
          query: vi.fn().mockResolvedValue({
            rows: [
              {
                id: 'dec-1',
                project_id: 'proj-1',
                title: 'Use Redis',
                description: 'In-memory store',
                status: 'rejected',
                proposed_by_type: 'assistant',
                evidence: {},
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                approved_at: null,
                supersedes_decision_id: null
              }
            ]
          })
        };
        return cb(client);
      })
    };

    const mockEventService: any = {
      recordEvent: vi.fn().mockResolvedValue({ id: 'evt-3' })
    };

    const decisionService = new DecisionService(mockDb, mockEventService);
    const decision = await decisionService.updateDecisionStatus('dec-1', 'rejected');

    expect(decision.status).toBe('rejected');
    expect(mockEventService.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'decision_rejected'
      }),
      expect.anything()
    );
  });
});
