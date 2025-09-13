// Handles all planning and replanning logic
import { 
  Workflow, Plan, Result
} from '../entities';
import { PlanningService } from './planning-service';
// import { MemoryService } from '../services/memory-service'; // Future memory integration
import { StateManager } from '../services/state-manager';
import { AgentReporter } from '../interfaces/agent-reporter.interface';
import { EnhancedEventBusInterface } from '../interfaces/event-bus.interface';

export interface ReplanContext {
  previousPlan: Plan;
  failureReason: string;
  currentState: any;
  attemptNumber: number;
}

export class WorkflowPlanningService {
  private currentPlan: Plan | null = null;
  private planHistory: Plan[] = [];
  
  constructor(
    private planningService: PlanningService,
    private stateManager: StateManager,
    private eventBus: EnhancedEventBusInterface,
    private reporter: AgentReporter
  ) {}

  /**
   * Initialize a plan for the workflow
   */
  async initializePlan(
    workflow: Workflow,
    startUrl?: string
  ): Promise<Result<Plan>> {
    this.reporter.log('📝 Creating initial plan...');
    
    const currentState = this.stateManager.getCurrentState();
    
    const planResult = await this.planningService.createPlan(workflow.goal, {
      goal: workflow.goal,
      url: startUrl || currentState?.url || '',
      previousAttempts: [], // No previous plans for initial planning
      workflowId: workflow.getId()
    });
    
    if (planResult.isSuccess()) {
      this.currentPlan = planResult.getValue();
      this.planHistory.push(this.currentPlan);
      this.eventBus.emit('plan:created' as any, { 
        planId: this.currentPlan.getId().toString(),
        stepCount: this.currentPlan.getSteps().length 
      });
    }
    
    return planResult;
  }

  /**
   * Replan the workflow based on failure context
   */
  async replanWorkflow(
    workflow: Workflow,
    context: ReplanContext
  ): Promise<Result<Plan>> {
    this.reporter.log('🔄 Replanning workflow...');
    const newPlanResult = await this.planningService.createPlan(
      workflow.goal,
      {
        goal: workflow.goal,
        url: context.currentState.url,
        previousAttempts: [],
        workflowId: workflow.getId()
      }
    );

    console.log('newPlanResult', JSON.stringify(newPlanResult, null, 2));
    
    if (newPlanResult.isSuccess()) {
      const newPlan = newPlanResult.getValue();
      
      this.currentPlan = newPlan;
      this.planHistory.push(newPlan);
      this.eventBus.emit('workflow:replanned' as any, {
        oldPlanId: context.previousPlan.getId().toString(),
        newPlanId: newPlan.getId().toString(),
        reason: context.failureReason
      });
      
      return Result.ok(newPlan);
    }
    
    return newPlanResult;
  }

  /**
   * Get current plan
   */
  getCurrentPlan(): Plan | null {
    return this.currentPlan;
  }

  /**
   * Get plan history
   */
  getPlanHistory(): Plan[] {
    return this.planHistory;
  }
}