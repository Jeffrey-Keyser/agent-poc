import { VoteCount, VotingThreshold, VotingResult } from '../value-objects/voting';
import { Result } from '../entities/result';

/**
 * RedFlagValidator - Interface for validating model responses
 * Implementations can check for hallucinations, invalid formats, etc.
 */
export interface RedFlagValidator<TResponse> {
  /**
   * Check if a response has red flags that should cause it to be rejected
   * @returns Array of red flags found, empty array if valid
   */
  validate(response: TResponse): string[];
}

/**
 * VotingOptions - Configuration for the voting algorithm
 */
export interface VotingOptions {
  /**
   * The voting threshold (k in the algorithm)
   * Leader must have k more votes than second place
   */
  threshold: VotingThreshold;

  /**
   * Maximum number of voting attempts before giving up
   * Prevents infinite loops in case of persistent validation failures
   */
  maxAttempts?: number;

  /**
   * Maximum number of steps in solution generation
   */
  maxSteps?: number;
}

/**
 * ModelSampler - Interface for sampling from a model
 * Represents the (M ∘ φ)(x) operation in the algorithm
 */
export interface ModelSampler<TState, TResponse> {
  /**
   * Sample a response from the model given the current state
   */
  sample(state: TState): Promise<TResponse>;
}

/**
 * ResponseParser - Interface for extracting action and next state from response
 * Represents ψa(r) and ψx(r) in the algorithm
 */
export interface ResponseParser<TResponse, TAction, TState> {
  /**
   * Extract the action from a model response
   */
  parseAction(response: TResponse): TAction;

  /**
   * Extract the next state from a model response
   */
  parseNextState(response: TResponse): TState;
}

/**
 * OptionKeyGenerator - Interface for generating keys from options
 * Used to identify equivalent options in voting
 */
export interface OptionKeyGenerator<T> {
  /**
   * Generate a unique key for an option
   * Options with the same key are considered equivalent
   */
  generateKey(option: T): string;
}

/**
 * Default key generator using JSON serialization
 */
export class JsonKeyGenerator<T> implements OptionKeyGenerator<T> {
  generateKey(option: T): string {
    return JSON.stringify(option);
  }
}

/**
 * VotingService - Domain service implementing the voting algorithm
 *
 * Implements three core algorithms:
 * 1. generate_solution: Main algorithm that generates a solution through voting
 * 2. do_voting: Voting mechanism with early stopping based on margin
 * 3. get_vote: Sample from model with validation
 *
 * This service can be used to achieve consensus among multiple model samples,
 * improving reliability and reducing hallucinations.
 */
export class VotingService {
  /**
   * Algorithm 1: generate_solution
   *
   * Generates a complete solution by running multiple steps of voting.
   * Each step uses voting to determine the next action and state.
   *
   * @param initialState - The starting state (x0 in the algorithm)
   * @param sampler - Model sampler (M in the algorithm)
   * @param parser - Response parser (ψa and ψx in the algorithm)
   * @param validator - Red flag validator
   * @param keyGenerator - Generates keys for option comparison
   * @param options - Voting configuration
   * @returns Array of actions representing the solution
   */
  async generateSolution<TState, TResponse, TAction>(
    initialState: TState,
    sampler: ModelSampler<TState, TResponse>,
    parser: ResponseParser<TResponse, TAction, TState>,
    validator: RedFlagValidator<TResponse>,
    keyGenerator: OptionKeyGenerator<TAction>,
    options: VotingOptions
  ): Promise<Result<TAction[]>> {
    const actions: TAction[] = [];
    let currentState = initialState;
    const maxSteps = options.maxSteps || 10;

    try {
      for (let step = 0; step < maxSteps; step++) {
        const voteResult = await this.doVoting(
          currentState,
          sampler,
          parser,
          validator,
          keyGenerator,
          options
        );

        if (voteResult.isFailure()) {
          return Result.fail(
            `Voting failed at step ${step}: ${voteResult.getError()}`
          );
        }

        const votingResult = voteResult.getValue();
        const action = votingResult.getWinner().action;
        const nextState = votingResult.getWinner().nextState;

        actions.push(action);
        currentState = nextState;
      }

      return Result.ok(actions);
    } catch (error) {
      return Result.fail(
        `Solution generation failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Algorithm 2: do_voting
   *
   * Runs a voting round until one option achieves the required margin.
   * Continues sampling until: votes[winner] >= k + max(votes[others])
   *
   * @param state - Current state (x in the algorithm)
   * @param sampler - Model sampler (M in the algorithm)
   * @param parser - Response parser
   * @param validator - Red flag validator
   * @param keyGenerator - Generates keys for option comparison
   * @param options - Voting configuration
   * @returns The winning option with its votes
   */
  async doVoting<TState, TResponse, TAction>(
    state: TState,
    sampler: ModelSampler<TState, TResponse>,
    parser: ResponseParser<TResponse, TAction, TState>,
    validator: RedFlagValidator<TResponse>,
    keyGenerator: OptionKeyGenerator<TAction>,
    options: VotingOptions
  ): Promise<Result<VotingResult<{ action: TAction; nextState: TState }>>> {
    let voteCount = VoteCount.create<{ action: TAction; nextState: TState }>();
    const threshold = options.threshold.getValue();
    const maxAttempts = options.maxAttempts || 1000;
    let attempts = 0;

    try {
      while (attempts < maxAttempts) {
        const voteResult = await this.getVote(state, sampler, parser, validator);

        if (voteResult.isFailure()) {
          attempts++;
          continue; // Skip this sample if it has red flags
        }

        const vote = voteResult.getValue();
        const optionKey = keyGenerator.generateKey(vote.action);

        voteCount = voteCount.addVote(optionKey, vote);
        attempts++;

        // Check if we have a winner with sufficient margin
        if (voteCount.hasWinner(threshold)) {
          const leader = voteCount.getLeader()!;
          const secondHighest = voteCount.getSecondHighestCount();

          return Result.ok(
            VotingResult.create(
              leader.option,
              leader.key,
              leader.count,
              attempts,
              secondHighest
            )
          );
        }
      }

      return Result.fail(
        `Voting failed to converge after ${maxAttempts} attempts`
      );
    } catch (error) {
      return Result.fail(
        `Voting failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Algorithm 3: get_vote
   *
   * Samples from the model and validates the response.
   * Retries until a valid response (no red flags) is obtained.
   *
   * @param state - Current state (x in the algorithm)
   * @param sampler - Model sampler (M ∘ φ in the algorithm)
   * @param parser - Response parser (ψa and ψx in the algorithm)
   * @param validator - Red flag validator
   * @returns Action and next state extracted from valid response
   */
  async getVote<TState, TResponse, TAction>(
    state: TState,
    sampler: ModelSampler<TState, TResponse>,
    parser: ResponseParser<TResponse, TAction, TState>,
    validator: RedFlagValidator<TResponse>,
    maxRetries: number = 10
  ): Promise<Result<{ action: TAction; nextState: TState }>> {
    let retries = 0;

    while (retries < maxRetries) {
      try {
        // Sample from model: r ∼ (M ∘ φ)(x)
        const response = await sampler.sample(state);

        // Check for red flags
        const redFlags = validator.validate(response);

        if (redFlags.length === 0) {
          // Extract action and next state: ψa(r), ψx(r)
          const action = parser.parseAction(response);
          const nextState = parser.parseNextState(response);

          return Result.ok({ action, nextState });
        }

        // Response has red flags, retry
        retries++;
      } catch (error) {
        retries++;
        if (retries >= maxRetries) {
          return Result.fail(
            `Failed to get valid vote after ${maxRetries} retries: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    }

    return Result.fail(`Failed to get valid vote after ${maxRetries} retries`);
  }

  /**
   * Simple voting for a single decision (no state transitions)
   * Useful for validating single agent outputs or choosing between options
   */
  async voteOnOptions<TOption>(
    options: TOption[],
    keyGenerator: OptionKeyGenerator<TOption>,
    threshold: VotingThreshold = VotingThreshold.default()
  ): Promise<Result<VotingResult<TOption>>> {
    if (options.length === 0) {
      return Result.fail('No options provided for voting');
    }

    let voteCount = VoteCount.create<TOption>();

    // Each option gets one vote
    for (const option of options) {
      const key = keyGenerator.generateKey(option);
      voteCount = voteCount.addVote(key, option);
    }

    // Check if we have a winner
    if (voteCount.hasWinner(threshold.getValue())) {
      const leader = voteCount.getLeader()!;
      const secondHighest = voteCount.getSecondHighestCount();

      return Result.ok(
        VotingResult.create(
          leader.option,
          leader.key,
          leader.count,
          options.length,
          secondHighest
        )
      );
    }

    return Result.fail('No clear winner in voting');
  }
}
