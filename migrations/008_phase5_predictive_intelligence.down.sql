-- Rollback Migration 008: Predictive Project Intelligence and Risk Detection

DROP TABLE IF EXISTS risk_evaluation_runs;
DROP TABLE IF EXISTS risk_mitigation_proposals;
DROP TABLE IF EXISTS risk_status_history;
DROP TABLE IF EXISTS risk_evidence_links;
DROP TABLE IF EXISTS project_risks;
