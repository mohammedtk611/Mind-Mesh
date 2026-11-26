import { SqliteDatabase } from '../db/sqliteConnection';
import {
  ContextRetrievalPackage,
  ContextRetrievalItem,
  RetrievalEntityType
} from '../../shared/types';
import { CrossProjectKnowledgeService } from './crossProjectKnowledgeService';

export class RetrievalService {
  private db: SqliteDatabase;
  private crossProjectService: CrossProjectKnowledgeService;

  constructor(db?: SqliteDatabase, crossProjectService?: CrossProjectKnowledgeService) {
    this.db = db || SqliteDatabase.getInstance();
    this.crossProjectService = crossProjectService || new CrossProjectKnowledgeService(this.db);
  }

  /**
   * Intelligently retrieve relevant project context for a task
   */
  public async retrieveContext(
    projectIdOrOpts: string | { projectId: string; taskId?: string; maxTokenBudget?: number; includeCrossProject?: boolean },
    taskId?: string,
    maxTokenBudget: number = 3000
  ): Promise<ContextRetrievalPackage> {
    const startTime = Date.now();
    let projectId: string;
    let actualTaskId = taskId;
    let actualBudget = maxTokenBudget;
    let includeCrossProject = false;

    if (typeof projectIdOrOpts === 'object') {
      projectId = projectIdOrOpts.projectId;
      actualTaskId = projectIdOrOpts.taskId;
      actualBudget = projectIdOrOpts.maxTokenBudget ?? 3000;
      includeCrossProject = projectIdOrOpts.includeCrossProject ?? false;
    } else {
      projectId = projectIdOrOpts;
    }

    // 1. Get project
    const projRes = await this.db.query<{ id: string; name: string; goal: string; status: string }>(
      'SELECT id, name, goal, status FROM projects WHERE id = $1;',
      [projectId]
    );
    if (projRes.rows.length === 0) {
      throw new Error(`Project ${projectId} not found.`);
    }
    const project = projRes.rows[0];

    // 2. Get active task details if specified
    let targetTask: { id: string; title: string; description: string; status: string; priority: string } | null = null;
    if (actualTaskId) {
      const taskRes = await this.db.query<{ id: string; title: string; description: string; status: string; priority: string }>(
        'SELECT id, title, description, status, priority FROM tasks WHERE id = $1 AND project_id = $2;',
        [actualTaskId, projectId]
      );
      if (taskRes.rows.length > 0) {
        targetTask = taskRes.rows[0];
      }
    }

    // 3. Extract query keywords from task title, description, and project goal
    const queryTerms = this.extractQueryTerms(
      `${project.name} ${project.goal} ${targetTask ? `${targetTask.title} ${targetTask.description}` : ''}`
    );

    const candidateItems: ContextRetrievalItem[] = [];

    // Always include Project Goal
    candidateItems.push({
      recordId: project.id,
      entityType: 'goal',
      title: `Project Goal: ${project.name}`,
      snippet: project.goal || 'No explicit goal specified.',
      relevanceScore: 100,
      inclusionReason: 'Foundational project objective',
      status: project.status,
      tokenEstimate: Math.ceil((project.goal?.length || 20) / 4),
      included: true
    });

    // Active Task (if specified)
    if (targetTask) {
      candidateItems.push({
        recordId: targetTask.id,
        entityType: 'task',
        title: `Active Task: ${targetTask.title}`,
        snippet: targetTask.description || targetTask.title,
        relevanceScore: 95,
        inclusionReason: 'Target task under execution',
        status: targetTask.status,
        tokenEstimate: Math.ceil(((targetTask.description?.length || 0) + targetTask.title.length + 30) / 4),
        included: true
      });

      // 4. Directly linked dependencies
      const depsRes = await this.db.query<{ id: string; title: string; description: string; status: string }>(`
        SELECT t.id, t.title, t.description, t.status
        FROM task_dependencies td
        JOIN tasks t ON td.depends_on_task_id = t.id
        WHERE td.task_id = $1;
      `, [targetTask.id]);

      for (const dep of depsRes.rows) {
        candidateItems.push({
          recordId: dep.id,
          entityType: 'task',
          title: `Dependency: ${dep.title}`,
          snippet: `[${dep.status.toUpperCase()}] ${dep.description || dep.title}`,
          relevanceScore: 85,
          inclusionReason: `Prerequisite dependency for "${targetTask.title}"`,
          status: dep.status,
          tokenEstimate: Math.ceil((dep.title.length + (dep.description?.length || 0) + 30) / 4),
          included: true
        });
      }
    }

    // 5. Approved decisions (strictly exclude unapproved proposals from approved state)
    const decisionsRes = await this.db.query<{
      id: string;
      title: string;
      description: string;
      rationale: string | null;
      status: string;
      supersedes_decision_id: string | null;
      created_at: string;
    }>(`
      SELECT id, title, description, rationale, status, supersedes_decision_id, created_at
      FROM decisions
      WHERE project_id = $1 AND status = 'approved' AND (supersedes_decision_id IS NULL OR id NOT IN (SELECT supersedes_decision_id FROM decisions WHERE supersedes_decision_id IS NOT NULL))
      ORDER BY approved_at DESC;
    `, [projectId]);

    for (const d of decisionsRes.rows) {
      const matchScore = this.calculateTermMatchScore(d.title + ' ' + d.description + ' ' + (d.rationale || ''), queryTerms);
      const score = 70 + Math.min(matchScore, 25);
      candidateItems.push({
        recordId: d.id,
        entityType: 'decision',
        title: `Approved Decision: ${d.title}`,
        snippet: `${d.description}${d.rationale ? ` (Rationale: ${d.rationale})` : ''}`,
        relevanceScore: score,
        inclusionReason: matchScore > 0 ? `Approved decision matching terms [${this.getMatchedTerms(d.title + ' ' + d.description, queryTerms).join(', ')}]` : 'Established architectural decision',
        status: d.status,
        tokenEstimate: Math.ceil((d.title.length + d.description.length + (d.rationale?.length || 0)) / 4),
        included: true
      });
    }

    // 6. Confirmed facts & project constraints
    const factsRes = await this.db.query<{
      id: string;
      fact_type: string;
      content: string;
      status: string;
      source_type: string;
      confidence: number | null;
    }>(`
      SELECT id, fact_type, content, status, source_type, confidence
      FROM project_facts
      WHERE project_id = $1 AND status IN ('confirmed', 'disputed')
      ORDER BY created_at DESC;
    `, [projectId]);

    for (const f of factsRes.rows) {
      const matchScore = this.calculateTermMatchScore(f.content, queryTerms);
      const isConstraint = f.fact_type === 'constraint';
      const isDisputed = f.status === 'disputed';

      let score = isConstraint ? 75 : 60;
      score += Math.min(matchScore, 20);
      if (isDisputed) score -= 10; // slightly penalize disputed claims but preserve for review

      candidateItems.push({
        recordId: f.id,
        entityType: isConstraint ? 'constraint' : 'fact',
        title: `${isConstraint ? 'Constraint' : isDisputed ? 'Disputed Fact' : 'Confirmed Fact'}: ${f.fact_type}`,
        snippet: f.content,
        relevanceScore: score,
        inclusionReason: isConstraint
          ? 'Mandatory project boundary condition'
          : isDisputed
          ? 'Unresolved disputed claim requiring verification'
          : matchScore > 0
          ? `Confirmed fact relevant to [${this.getMatchedTerms(f.content, queryTerms).join(', ')}]`
          : 'Verified background fact',
        status: f.status,
        tokenEstimate: Math.ceil(f.content.length / 4),
        included: true
      });
    }

    // 7. Recent assistant responses & captured reviews
    const responsesRes = await this.db.query<{
      id: string;
      provider: string;
      capture_method: string;
      raw_content: string;
      structured_output: string;
      verification_status: string;
      review_status: string;
      created_at: string;
    }>(`
      SELECT id, provider, capture_method, raw_content, structured_output, verification_status, review_status, created_at
      FROM assistant_responses
      WHERE project_id = $1
      ORDER BY created_at DESC
      LIMIT 10;
    `, [projectId]);

    for (const resp of responsesRes.rows) {
      const matchScore = this.calculateTermMatchScore(resp.raw_content, queryTerms);
      if (matchScore > 5 || resp.verification_status === 'confirmed') {
        const preview = resp.raw_content.slice(0, 300) + (resp.raw_content.length > 300 ? '...' : '');
        candidateItems.push({
          recordId: resp.id,
          entityType: 'response',
          title: `Captured Response (${resp.provider}) [${resp.verification_status}]`,
          snippet: preview,
          relevanceScore: 50 + Math.min(matchScore, 30),
          inclusionReason: `Prior assistant output matching query terms [${this.getMatchedTerms(resp.raw_content, queryTerms).join(', ')}]`,
          status: resp.verification_status,
          tokenEstimate: Math.ceil(preview.length / 4),
          included: true
        });
      }
    }

    // 8. Artifacts (code links, design notes)
    const artifactsRes = await this.db.query<{
      id: string;
      name: string;
      description: string | null;
      artifact_type: string;
      content_text: string | null;
    }>(`
      SELECT id, name, description, artifact_type, content_text
      FROM artifacts
      WHERE project_id = $1
      ORDER BY created_at DESC
      LIMIT 15;
    `, [projectId]);

    for (const art of artifactsRes.rows) {
      const matchScore = this.calculateTermMatchScore(art.name + ' ' + (art.description || '') + ' ' + (art.content_text || ''), queryTerms);
      if (matchScore > 5) {
        candidateItems.push({
          recordId: art.id,
          entityType: 'artifact',
          title: `Artifact: ${art.name} (${art.artifact_type})`,
          snippet: art.description || (art.content_text?.slice(0, 200) || art.name),
          relevanceScore: 45 + Math.min(matchScore, 30),
          inclusionReason: `Relevant deliverable artifact matching terms [${this.getMatchedTerms(art.name + ' ' + (art.description || ''), queryTerms).join(', ')}]`,
          status: 'present',
          tokenEstimate: Math.ceil((art.name.length + (art.description?.length || 50)) / 4),
          included: true
        });
      }
    }

    // 8.5 Authorized Cross-Project Knowledge (if requested)
    if (includeCrossProject) {
      try {
        const sharedKnowledge = await this.crossProjectService.getSharedForProject(projectId);
        for (const item of sharedKnowledge) {
          if (item.compatibilityRating === 'incompatible') {
            continue; // Skip incompatible items
          }

          const matchScore = this.calculateTermMatchScore(
            `${item.title} ${item.summary} ${item.sanitizedContent}`,
            queryTerms
          );

          // Base score depends on compatibility rating
          let baseScore = item.compatibilityRating === 'compatible' ? 65 : 50;
          if (item.compatibilityRating === 'outdated') baseScore = 35;
          const score = Math.min(baseScore + Math.min(matchScore, 25), 90);

          const snippet = `[${item.sharingCategory.toUpperCase()} | Rating: ${item.compatibilityRating.toUpperCase()}] ${item.summary}\n${item.sanitizedContent.slice(0, 300)}${item.sanitizedContent.length > 300 ? '...' : ''}`;
          const provenanceTag = `[Cross-Project: ${item.sourceProjectName || 'Shared Project'}]`;

          candidateItems.push({
            recordId: item.id,
            entityType: 'cross_project_knowledge',
            title: `${provenanceTag} ${item.title}`,
            snippet,
            relevanceScore: score,
            inclusionReason: `Cross-project ${item.sharingCategory} from "${item.sourceProjectName || 'shared project'}" (${item.compatibilityRating}): ${item.compatibilityReasons.join('; ')}`,
            status: item.status,
            tokenEstimate: Math.ceil((item.title.length + item.summary.length + Math.min(item.sanitizedContent.length, 300) + 40) / 4),
            provenanceTag,
            compatibilityRating: item.compatibilityRating,
            included: true
          });
        }
      } catch (err) {
        console.warn('[RetrievalService] Failed to fetch cross-project knowledge:', err);
      }
    }

    // 9. Deduplicate candidates by recordId
    const seenIds = new Set<string>();
    const uniqueCandidates: ContextRetrievalItem[] = [];
    for (const item of candidateItems) {
      if (!seenIds.has(item.recordId)) {
        seenIds.add(item.recordId);
        uniqueCandidates.push(item);
      }
    }

    // 10. Sort candidates by relevance score descending
    uniqueCandidates.sort((a, b) => b.relevanceScore - a.relevanceScore);

    // 11. Enforce token budget
    let currentTokens = 0;
    const finalItems: ContextRetrievalItem[] = [];
    let excludedCount = 0;

    for (const item of uniqueCandidates) {
      if (currentTokens + item.tokenEstimate <= actualBudget) {
        item.included = true;
        currentTokens += item.tokenEstimate;
        finalItems.push(item);
      } else {
        item.included = false;
        excludedCount++;
      }
    }

    // 12. Compile deterministic prompt package markdown
    const compiledPrompt = this.compilePromptMarkdown(project, targetTask, finalItems);
    const durationMs = Date.now() - startTime;
    const crossProjectCount = finalItems.filter(i => i.entityType === 'cross_project_knowledge').length;

    try {
      await this.db.query(`
        INSERT INTO retrieval_query_logs (
          id, project_id, task_id, retrieval_method, query_terms,
          duration_ms, items_retrieved_count, items_included_count,
          items_excluded_count, total_token_estimate, token_budget,
          cross_project_included, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13);
      `, [
        `rql-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        projectId,
        actualTaskId || null,
        includeCrossProject ? 'cross_project_graph_hybrid' : 'lexical_graph_hybrid',
        queryTerms.join(' '),
        durationMs,
        uniqueCandidates.length,
        finalItems.length,
        excludedCount,
        currentTokens,
        actualBudget,
        crossProjectCount > 0 ? 1 : 0,
        new Date().toISOString()
      ]);
    } catch {
      // Non-blocking in case table not yet created
    }

    return {
      projectId,
      taskId: actualTaskId || null,
      queryTerms,
      items: finalItems,
      totalTokenEstimate: currentTokens,
      maxTokenBudget: actualBudget,
      excludedRecordsCount: excludedCount,
      generatedAt: new Date().toISOString(),
      compiledPrompt
    };
  }

  /**
   * Extract meaningful non-stopword query tokens
   */
  private extractQueryTerms(text: string): string[] {
    const stopwords = new Set([
      'the', 'is', 'at', 'which', 'on', 'and', 'a', 'an', 'in', 'to', 'for', 'of',
      'or', 'by', 'with', 'from', 'as', 'that', 'this', 'it', 'be', 'are', 'was'
    ]);

    const words = text
      .toLowerCase()
      .replace(/[^a-z0-9\s_-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !stopwords.has(w));

    return Array.from(new Set(words));
  }

  /**
   * Calculate deterministic term match score
   */
  private calculateTermMatchScore(content: string, terms: string[]): number {
    if (!content || terms.length === 0) return 0;
    const lower = content.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (lower.includes(term)) {
        score += 8;
      }
    }
    return score;
  }

  private getMatchedTerms(content: string, terms: string[]): string[] {
    if (!content) return [];
    const lower = content.toLowerCase();
    return terms.filter((t) => lower.includes(t)).slice(0, 4);
  }

  /**
   * Format the final assembled prompt
   */
  private compilePromptMarkdown(
    project: { name: string; goal: string },
    task: { id: string; title: string; description: string; status: string; priority: string } | null,
    items: ContextRetrievalItem[]
  ): string {
    const lines: string[] = [
      `# Project Workspace Context: ${project.name}`,
      `> **Goal**: ${project.goal}`,
      ''
    ];

    if (task) {
      lines.push(`## Target Task: ${task.title}`);
      lines.push(`- **Status**: ${task.status.toUpperCase()} | **Priority**: ${task.priority.toUpperCase()}`);
      if (task.description) {
        lines.push(`- **Requirements & Details**:\n${task.description}`);
      }
      lines.push('');
    }

    const constraints = items.filter((i) => i.entityType === 'constraint');
    if (constraints.length > 0) {
      lines.push('## Project Constraints (Mandatory):');
      for (const c of constraints) {
        lines.push(`- ⚠️ ${c.snippet}`);
      }
      lines.push('');
    }

    const decisions = items.filter((i) => i.entityType === 'decision');
    if (decisions.length > 0) {
      lines.push('## Established Architectural Decisions:');
      for (const d of decisions) {
        lines.push(`- **${d.title.replace('Approved Decision: ', '')}**: ${d.snippet}`);
      }
      lines.push('');
    }

    const facts = items.filter((i) => i.entityType === 'fact');
    if (facts.length > 0) {
      lines.push('## Confirmed Facts & Technical Knowledge:');
      for (const f of facts) {
        lines.push(`- ${f.snippet}`);
      }
      lines.push('');
    }

    const crossProjectItems = items.filter((i) => i.entityType === 'cross_project_knowledge');
    if (crossProjectItems.length > 0) {
      lines.push('## Cross-Project Reusable Knowledge (Approved & Sanitized):');
      for (const cp of crossProjectItems) {
        lines.push(`- 🌐 **${cp.title}** [Rating: ${cp.compatibilityRating || 'needs_review'}]:`);
        lines.push(`  ${cp.snippet.replace(/\n/g, '\n  ')}`);
      }
      lines.push('');
    }

    const dependencies = items.filter((i) => i.entityType === 'task' && i.recordId !== task?.id);
    if (dependencies.length > 0) {
      lines.push('## Linked Task Dependencies:');
      for (const dep of dependencies) {
        lines.push(`- ${dep.title}: ${dep.snippet}`);
      }
      lines.push('');
    }

    const priorOutputs = items.filter((i) => i.entityType === 'response');
    if (priorOutputs.length > 0) {
      lines.push('## Reference Prior Outputs (Untrusted Reference Only):');
      for (const po of priorOutputs) {
        lines.push(`> [${po.title}]\n> ${po.snippet}\n`);
      }
      lines.push('');
    }

    lines.push('## Output Format & Submission Instructions:');
    lines.push('Please return your response with:');
    lines.push('1. **Summary**: Concise overview of your solution/recommendation.');
    lines.push('2. **Proposed Result**: The detailed deliverable, plan, or code.');
    lines.push('3. **Assumptions & Evidence**: Justification and explicit evidence backing any assertions.');
    lines.push('4. **Risks & Open Questions**: Any identified uncertainties or unresolved constraints.');
    lines.push('5. **Recommended Next Steps**: Explicit follow-up actions.');

    return lines.join('\n');
  }
}
