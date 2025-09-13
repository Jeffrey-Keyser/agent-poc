// SIMPLIFIED WorkflowManager - Now just coordinates between extracted services
import { 
  Workflow, Plan, Result, Session, ExecutionContext
} from '../entities';
import { WorkflowResult } from '../types/agent-types';
import { WorkflowOrchestrator } from '../domain-services/workflow-orchestrator';
import { WorkflowPlanningService } from '../domain-services/workflow-planning-service';
import { WorkflowEventCoordinator } from '../domain-services/workflow-event-coordinator';
import { WorkflowStateCoordinator } from '../domain-services/workflow-state-coordinator';
import { 
  WorkflowRepository, 
  PlanRepository, 
  MemoryRepository 
} from '../repositories';
import { WorkflowAggregate } from '../aggregates/workflow-aggregate';
import { ExecutionAggregate } from '../aggregates/execution-aggregate';
import { SessionId, Url } from '../value-objects';
import { ITaskSummarizer } from '../interfaces/agent.interface';
import { Variable } from '../value-objects/variable';
import { Viewport } from '../value-objects/web/viewport';
import { StepResult } from '../types/agent-types';

export interface WorkflowManagerConfig {
  maxRetries?: number;
  timeout?: number;
  enableReplanning?: boolean;
}

export class WorkflowManager {
  private executionAggregate: ExecutionAggregate | null = null;
  private workflow: Workflow | null = null;
  private currentPlan: Plan | null = null;
  private startTime: Date | null = null;
  
  constructor(
    private orchestrator: WorkflowOrchestrator,
    private planningService: WorkflowPlanningService,
    private eventCoordinator: WorkflowEventCoordinator,
    private stateCoordinator: WorkflowStateCoordinator,
    private repositories: {
      workflow: WorkflowRepository;
      plan: PlanRepository;
      memory: MemoryRepository;
    },
    private summarizer?: ITaskSummarizer,
    private config: WorkflowManagerConfig = {}
  ) {
    this.config = {
      maxRetries: 3,
      timeout: 300000,
      enableReplanning: true,
      ...config
    };
    
    this.setupEventListeners();
  }

  /**
   * Execute a workflow with the given goal
   */
  async execute(goal: string, startUrl?: string): Promise<WorkflowResult> {
    this.startTime = new Date();
    this.eventCoordinator.emitEvent('workflow:started', { goal, startUrl });
    
    try {
      await this.initializeWorkflow(goal, startUrl);
      
      const executionResult = await this.executeWorkflow();
      
      await this.finalizeWorkflow(executionResult);
      return this.buildWorkflowResult();
    } catch (error) {
      this.handleWorkflowError(error as Error);
      throw error;
    } finally {
      await this.cleanup();
    }
  }

  /**
   * Initialize workflow with plan
   */
  private async initializeWorkflow(goal: string, startUrl?: string): Promise<void> {
    const variables: Variable[] = [];
    const workflowResult = Workflow.create(goal, startUrl || '', variables);
    if (workflowResult.isFailure()) {
      throw new Error(`Failed to create workflow: ${workflowResult.getError()}`);
    }
    this.workflow = workflowResult.getValue();
    await this.repositories.workflow.save(this.workflow);
    
    await this.stateCoordinator.initializeState(startUrl);
    
    const planResult = await this.planningService.initializePlan(this.workflow, startUrl);
    if (planResult.isFailure()) {
      throw new Error(`Failed to create plan: ${planResult.getError()}`);
    }
    
    this.currentPlan = planResult.getValue();
    await this.repositories.plan.save(this.currentPlan);
    
    // Create session for aggregate
    const sessionResult = Session.createDefault(this.workflow.getId());
    if (sessionResult.isFailure()) {
      throw new Error(`Failed to create session: ${sessionResult.getError()}`);
    }
    
    // Create workflow aggregate (for potential future use)
    const workflowAggregateResult = WorkflowAggregate.create(
      this.workflow,
      this.currentPlan,
      sessionResult.getValue()
    );
    if (workflowAggregateResult.isFailure()) {
      throw new Error(`Failed to create workflow aggregate: ${workflowAggregateResult.getError()}`);
    }
    
    const sessionId = SessionId.generate();
    const viewport: Viewport = Viewport.desktop();
    const urlResult = startUrl ? Url.create(startUrl) : Url.create('');
    if (!urlResult.isSuccess()) {
      throw new Error(`Failed to create URL: ${urlResult.getError()}`);
    }
    
    const contextResult = ExecutionContext.create(
      sessionId,
      this.workflow.getId(),
      urlResult.getValue(),
      viewport
    );
    if (contextResult.isFailure()) {
      throw new Error(`Failed to create execution context: ${contextResult.getError()}`);
    }
    
    const stateManager = this.stateCoordinator.getStateManager();
    const executionAggregateResult = ExecutionAggregate.create(contextResult.getValue(), stateManager);
    if (executionAggregateResult.isFailure()) {
      throw new Error(`Failed to create execution aggregate: ${executionAggregateResult.getError()}`);
    }
    this.executionAggregate = executionAggregateResult.getValue();
  }

  /**
   * Execute the workflow using orchestrator
   */
  private async executeWorkflow(): Promise<Result<Map<string, StepResult>>> {
    if (!this.workflow || !this.currentPlan || !this.executionAggregate) {
      return Result.fail('Workflow not properly initialized');
    }
    
    let attemptCount = 0;
    let lastError: string | null = null;
    
    while (attemptCount < 3) {
      attemptCount++;
      
      const context = this.executionAggregate.getContext();
      const result = await this.orchestrator.executeWorkflow(
        this.workflow,
        this.currentPlan,
        context
      );
      
      if (result.isSuccess()) {
        return result;
      }
      
      lastError = result.getError();
      
      if (this.config.enableReplanning) {
        const replanResult = await this.planningService.replanWorkflow(
          this.workflow,
          {
            previousPlan: this.currentPlan,
            failureReason: lastError,
            currentState: this.stateCoordinator.getCurrentContext(),
            attemptNumber: attemptCount
          }
        );
        
        if (replanResult.isSuccess()) {
          this.currentPlan = replanResult.getValue();
          await this.repositories.plan.save(this.currentPlan);
          continue;
        }
      }
      
      break;
    }
    
    return Result.fail(lastError || 'Workflow execution failed');
  }

  /**
   * Finalize workflow execution
   */
  private async finalizeWorkflow(executionResult: Result<Map<string, StepResult>>): Promise<void> {
    if (!this.workflow || !this.currentPlan) return;
    
    const success = executionResult.isSuccess();
    const extractedData = this.stateCoordinator.getExtractedData();
    
    await this.stateCoordinator.updateMemory(
      this.workflow,
      this.currentPlan,
      success,
      extractedData
    );
    
    if (this.summarizer && success) {
      const summarizerInput = {
        goal: this.workflow.goal,
        plan: this.currentPlan.getSteps().map(step => ({
          id: step.getId().toString(),
          step: step.getOrder(),
          description: step.getDescription(),
          expectedOutcome: step.getDescription()
        })),
        completedSteps: [], // Would be populated from completed steps
        extractedData: extractedData,
        totalDuration: this.getDuration(),
        startTime: this.startTime || new Date(),
        endTime: new Date(),
        errors: [],
        url: ''
      };
      
      const summary = await this.summarizer.execute(summarizerInput);
      this.eventCoordinator.emitEvent('workflow:summary', { summary });
    }
    
    // Emit completion event
    this.eventCoordinator.emitEvent('workflow:completed', {
      workflowId: this.workflow.getId(),
      success,
      extractedData,
      duration: this.getDuration()
    });
  }

  /**
   * Build the workflow result
   */
  private buildWorkflowResult(): WorkflowResult {
    const extractedData = this.stateCoordinator.getExtractedData();
    const progress = this.orchestrator.getProgress();
    
    // Determine status based on progress
    let status: 'success' | 'failure' | 'partial' | 'degraded' = 'failure';
    const completionPercentage = progress.total > 0 ? (progress.completed / progress.total) * 100 : 0;
    
    if (completionPercentage === 100) {
      status = 'success';
    } else if (completionPercentage >= 70) {
      status = 'partial';
    } else if (completionPercentage >= 40) {
      status = 'degraded';
    }
    
    return {
      id: this.workflow?.getId().toString() || '',
      goal: this.workflow?.goal || '',
      status,
      completedTasks: [], // Would be populated from completed task IDs
      completedSteps: [], // Would be populated from completed steps
      failedTasks: [], // Would be populated from failed tasks
      extractedData,
      summary: `Workflow completed with ${completionPercentage.toFixed(1)}% progress`,
      startTime: this.startTime || new Date(),
      endTime: new Date(),
      duration: this.getDuration()
    };
  }

  /**
   * Setup event listeners
   */
  private setupEventListeners(): void {
    this.eventCoordinator.setupWorkflowListeners({
      onStepComplete: (step) => this.handleStepComplete(step),
      onError: (error) => this.handleError(error)
    });
    
  }

  /**
   * Handle step completion
   */
  private handleStepComplete(step: StepResult): void {
    // Could trigger intermediate actions or logging
    console.log(`Step completed: ${step.stepId}`);
  }

  /**
   * Handle errors
   */
  private handleError(error: Error): void {
    console.error(`Workflow error: ${error.message}`);
  }

  /**
   * Handle workflow error
   */
  private handleWorkflowError(error: Error): void {
    this.eventCoordinator.emitEvent('workflow:failed', {
      workflowId: this.workflow?.getId(),
      error: error.message,
      duration: this.getDuration()
    });
  }

  /**
   * Get execution duration
   */
  private getDuration(): number {
    if (!this.startTime) return 0;
    return Date.now() - this.startTime.getTime();
  }

  /**
   * Cleanup resources
   */
  private async cleanup(): Promise<void> {
    this.orchestrator.reset();
    this.stateCoordinator.reset();
    this.eventCoordinator.cleanup();
    
    this.executionAggregate = null;
    this.workflow = null;
    this.currentPlan = null;
    this.startTime = null;
  }
}