import {
  VotingService,
  RedFlagValidator,
  ModelSampler,
  ResponseParser,
  OptionKeyGenerator,
  JsonKeyGenerator,
  VotingOptions
} from '../domain-services/voting-service';
import { VotingThreshold, VotingResult } from '../value-objects/voting';
import { Result } from '../entities/result';
import { ITaskPlanner, ITaskExecutor, PlannerInput, PlannerOutput, ExecutorInput, ExecutorOutput } from '../interfaces/agent.interface';

/**
 * Generic validator for agent responses
 * Checks for common red flags like missing required fields, invalid formats, etc.
 */
export class AgentResponseValidator<T> implements RedFlagValidator<T> {
  constructor(
    private requiredFields: (keyof T)[],
    private customValidators?: Array<(response: T) => string | null>
  ) {}

  validate(response: T): string[] {
    const redFlags: string[] = [];

    // Check required fields
    for (const field of this.requiredFields) {
      if (response[field] === undefined || response[field] === null) {
        redFlags.push(`Missing required field: ${String(field)}`);
      }
    }

    // Run custom validators
    if (this.customValidators) {
      for (const validator of this.customValidators) {
        const error = validator(response);
        if (error) {
          redFlags.push(error);
        }
      }
    }

    return redFlags;
  }
}

/**
 * Planner-specific validator
 */
export class PlannerOutputValidator implements RedFlagValidator<PlannerOutput> {
  validate(response: PlannerOutput): string[] {
    const redFlags: string[] = [];

    if (!response.strategy || response.strategy.length === 0) {
      redFlags.push('Empty strategy');
    }

    if (response.strategy && response.strategy.length > 10) {
      redFlags.push('Strategy too long (>10 steps)');
    }

    if (!response.goal || response.goal.trim() === '') {
      redFlags.push('Missing or empty goal');
    }

    return redFlags;
  }
}

/**
 * Executor-specific validator
 */
export class ExecutorOutputValidator implements RedFlagValidator<ExecutorOutput> {
  validate(response: ExecutorOutput): string[] {
    const redFlags: string[] = [];

    if (!response.result || response.result.trim() === '') {
      redFlags.push('Empty result');
    }

    if (response.success === undefined) {
      redFlags.push('Missing success flag');
    }

    if (!response.actions || response.actions.length === 0) {
      redFlags.push('No actions specified');
    }

    return redFlags;
  }
}

/**
 * Sampler adapter for TaskPlanner
 */
export class PlannerSampler implements ModelSampler<PlannerInput, PlannerOutput> {
  constructor(private planner: ITaskPlanner) {}

  async sample(state: PlannerInput): Promise<PlannerOutput> {
    return this.planner.execute(state);
  }
}

/**
 * Sampler adapter for TaskExecutor
 */
export class ExecutorSampler implements ModelSampler<ExecutorInput, ExecutorOutput> {
  constructor(private executor: ITaskExecutor) {}

  async sample(state: ExecutorInput): Promise<ExecutorOutput> {
    return this.executor.execute(state);
  }
}

/**
 * Simple parser for stateless voting (action only, no state transition)
 */
export class StatelessParser<TResponse> implements ResponseParser<TResponse, TResponse, TResponse> {
  parseAction(response: TResponse): TResponse {
    return response;
  }

  parseNextState(response: TResponse): TResponse {
    return response;
  }
}

/**
 * Key generator for PlannerOutput - compares strategy content
 */
export class PlannerOutputKeyGenerator implements OptionKeyGenerator<PlannerOutput> {
  generateKey(option: PlannerOutput): string {
    // Generate key based on strategy steps
    const strategyKeys = option.strategy.map(task => {
      return `${task.getIntent().getValue()}-${task.getDescription()}`;
    }).join('|');
    return strategyKeys;
  }
}

/**
 * Key generator for ExecutorOutput - compares actions and results
 */
export class ExecutorOutputKeyGenerator implements OptionKeyGenerator<ExecutorOutput> {
  generateKey(option: ExecutorOutput): string {
    const actionsKey = option.actions.map(a => JSON.stringify(a)).join('|');
    return `${option.success}-${actionsKey}`;
  }
}

/**
 * VotingAgentWrapper - Adds voting capabilities to existing agents
 *
 * This wrapper allows running any agent multiple times and using voting
 * to select the most reliable output, reducing hallucinations and errors.
 */
export class VotingAgentWrapper {
  private votingService: VotingService;

  constructor() {
    this.votingService = new VotingService();
  }

  /**
   * Execute a planner with voting for improved reliability
   *
   * @param planner - The task planner agent
   * @param input - Planner input
   * @param options - Voting options (threshold, max attempts, etc.)
   * @returns The voted-on plan with confidence metrics
   */
  async executePlannerWithVoting(
    planner: ITaskPlanner,
    input: PlannerInput,
    options?: Partial<VotingOptions>
  ): Promise<Result<{ output: PlannerOutput; votingResult: VotingResult<PlannerOutput> }>> {
    const sampler = new PlannerSampler(planner);
    const validator = new PlannerOutputValidator();
    const parser = new StatelessParser<PlannerOutput>();
    const keyGenerator = new PlannerOutputKeyGenerator();

    const votingOptions: VotingOptions = {
      threshold: options?.threshold || VotingThreshold.default(),
      maxAttempts: options?.maxAttempts || 50,
      maxSteps: 1 // For single execution, not multi-step
    };

    // Use do_voting to get consensus on a single planning decision
    const result = await this.votingService.doVoting(
      input,
      sampler,
      parser,
      validator,
      keyGenerator,
      votingOptions
    );

    if (result.isFailure()) {
      return Result.fail(result.getError());
    }

    const votingResult = result.getValue();
    return Result.ok({
      output: votingResult.getWinner().action,
      votingResult
    });
  }

  /**
   * Execute a task executor with voting for improved reliability
   *
   * @param executor - The task executor agent
   * @param input - Executor input
   * @param options - Voting options
   * @returns The voted-on execution result with confidence metrics
   */
  async executeTaskWithVoting(
    executor: ITaskExecutor,
    input: ExecutorInput,
    options?: Partial<VotingOptions>
  ): Promise<Result<{ output: ExecutorOutput; votingResult: VotingResult<ExecutorOutput> }>> {
    const sampler = new ExecutorSampler(executor);
    const validator = new ExecutorOutputValidator();
    const parser = new StatelessParser<ExecutorOutput>();
    const keyGenerator = new ExecutorOutputKeyGenerator();

    const votingOptions: VotingOptions = {
      threshold: options?.threshold || VotingThreshold.default(),
      maxAttempts: options?.maxAttempts || 50,
      maxSteps: 1
    };

    const result = await this.votingService.doVoting(
      input,
      sampler,
      parser,
      validator,
      keyGenerator,
      votingOptions
    );

    if (result.isFailure()) {
      return Result.fail(result.getError());
    }

    const votingResult = result.getValue();
    return Result.ok({
      output: votingResult.getWinner().action,
      votingResult
    });
  }

  /**
   * Generic voting wrapper for any agent
   *
   * @param agent - Function that executes the agent
   * @param input - Agent input
   * @param validator - Red flag validator
   * @param keyGenerator - Key generator for comparing outputs
   * @param options - Voting options
   * @returns Voted result with confidence
   */
  async executeWithVoting<TInput, TOutput>(
    agent: (input: TInput) => Promise<TOutput>,
    input: TInput,
    validator: RedFlagValidator<TOutput>,
    keyGenerator: OptionKeyGenerator<TOutput>,
    options?: Partial<VotingOptions>
  ): Promise<Result<{ output: TOutput; votingResult: VotingResult<TOutput> }>> {
    const sampler: ModelSampler<TInput, TOutput> = {
      sample: async (state: TInput) => agent(state)
    };

    const parser = new StatelessParser<TOutput>();

    const votingOptions: VotingOptions = {
      threshold: options?.threshold || VotingThreshold.default(),
      maxAttempts: options?.maxAttempts || 50,
      maxSteps: 1
    };

    const result = await this.votingService.doVoting(
      input,
      sampler,
      parser,
      validator,
      keyGenerator,
      votingOptions
    );

    if (result.isFailure()) {
      return Result.fail(result.getError());
    }

    const votingResult = result.getValue();
    return Result.ok({
      output: votingResult.getWinner().action,
      votingResult
    });
  }
}
