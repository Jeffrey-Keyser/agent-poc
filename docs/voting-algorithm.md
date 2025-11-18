# Voting Algorithm Implementation

## Overview

The voting algorithm implementation provides a robust mechanism for achieving consensus among multiple model samples, improving reliability and reducing hallucinations in AI agent decisions.

This implementation is based on a margin-based voting algorithm with early stopping, where a winner is determined when one option achieves a specified margin (k votes) over all other options.

## Core Algorithms

### Algorithm 1: generate_solution

Generates a complete solution by running multiple steps of voting. Each step uses voting to determine the next action and state.

```typescript
// Pseudocode
function generate_solution(x0, M, k, steps):
  A = []  // Action list
  x = x0  // Current state

  for s in steps:
    (a, x) = do_voting(x, M, k)
    A.append(a)

  return A
```

### Algorithm 2: do_voting

Runs a voting round until one option achieves the required margin. Continues sampling until: `votes[winner] >= k + max(votes[others])`

```typescript
// Pseudocode
function do_voting(x, M, k):
  V = {}  // Vote counts

  while true:
    y = get_vote(x, M)
    V[y] = V[y] + 1

    if V[y] >= k + max(v for other v in V):
      return y
```

### Algorithm 3: get_vote

Samples from the model and validates the response. Retries until a valid response (no red flags) is obtained.

```typescript
// Pseudocode
function get_vote(x, M):
  while true:
    r ~ (M ∘ φ)(x)  // Sample from model

    if r has no red flags:
      return ψa(r), ψx(r)  // Extract action and next state
```

## Architecture

### Domain Components

#### Value Objects

**VoteCount**: Tracks votes for different options
- `addVote(key, option)`: Add a vote
- `getLeader()`: Get option with most votes
- `hasWinner(threshold)`: Check if leader has sufficient margin

**VotingThreshold**: The k parameter (required margin)
- `create(value)`: Create with custom threshold
- `default()`: k=2 (requires 2 vote margin)
- `simpleMajority()`: k=1
- `strongConsensus()`: k=3

**VotingResult**: Outcome of a voting round
- `getWinner()`: Get winning option
- `getMargin()`: Vote margin (winner - second place)
- `getConfidence()`: Confidence score based on margin and votes

#### Domain Service

**VotingService**: Implements the three core algorithms
- `generateSolution()`: Multi-step solution generation
- `doVoting()`: Single voting round with early stopping
- `getVote()`: Validated model sampling
- `voteOnOptions()`: Simple voting for static options

### Infrastructure Components

**VotingAgentWrapper**: Integration with existing agents
- `executePlannerWithVoting()`: Run planner with voting
- `executeTaskWithVoting()`: Run executor with voting
- `executeWithVoting()`: Generic wrapper for any agent

## Usage Examples

### Example 1: Using VotingService Directly

```typescript
import {
  VotingService,
  ModelSampler,
  ResponseParser,
  RedFlagValidator,
  JsonKeyGenerator,
} from '@/core/domain-services';
import { VotingThreshold } from '@/core/value-objects';

// Define your state and response types
interface State {
  currentPage: string;
  data: any;
}

interface Response {
  action: string;
  nextPage: string;
  valid: boolean;
}

// Implement validator
class MyValidator implements RedFlagValidator<Response> {
  validate(response: Response): string[] {
    const redFlags: string[] = [];

    if (!response.valid) {
      redFlags.push('Invalid response flag');
    }

    if (!response.action || response.action === '') {
      redFlags.push('Missing action');
    }

    return redFlags;
  }
}

// Implement sampler
class MySampler implements ModelSampler<State, Response> {
  constructor(private llm: LLM) {}

  async sample(state: State): Promise<Response> {
    // Call your LLM here
    const result = await this.llm.generate(state);
    return result;
  }
}

// Implement parser
class MyParser implements ResponseParser<Response, string, State> {
  parseAction(response: Response): string {
    return response.action;
  }

  parseNextState(response: Response): State {
    return {
      currentPage: response.nextPage,
      data: {}
    };
  }
}

// Use the voting service
const votingService = new VotingService();
const sampler = new MySampler(llm);
const validator = new MyValidator();
const parser = new MyParser();
const keyGen = new JsonKeyGenerator<string>();

const result = await votingService.doVoting(
  initialState,
  sampler,
  parser,
  validator,
  keyGen,
  {
    threshold: VotingThreshold.default(), // k=2
    maxAttempts: 50
  }
);

if (result.isSuccess()) {
  const votingResult = result.getValue();
  console.log('Winner:', votingResult.getWinner());
  console.log('Votes:', votingResult.getVotes());
  console.log('Margin:', votingResult.getMargin());
  console.log('Confidence:', votingResult.getConfidence());
}
```

### Example 2: Using VotingAgentWrapper with Existing Agents

```typescript
import { VotingAgentWrapper } from '@/core/services/voting-agent-wrapper';
import { VotingThreshold } from '@/core/value-objects';
import { TaskPlannerAgent } from '@/core/agents/task-planner';

// Create wrapper
const votingWrapper = new VotingAgentWrapper();

// Create your agent
const planner = new TaskPlannerAgent(llm);

// Execute with voting for improved reliability
const result = await votingWrapper.executePlannerWithVoting(
  planner,
  {
    goal: 'Find and add item to cart',
    url: 'https://example.com',
    currentState: pageState
  },
  {
    threshold: VotingThreshold.strongConsensus(), // k=3
    maxAttempts: 100
  }
);

if (result.isSuccess()) {
  const { output, votingResult } = result.getValue();

  console.log('Plan:', output.strategy);
  console.log('Confidence:', votingResult.getConfidence());
  console.log('Total attempts:', votingResult.getTotalAttempts());
}
```

### Example 3: Simple Voting on Static Options

```typescript
import { VotingService } from '@/core/domain-services';
import { JsonKeyGenerator } from '@/core/domain-services';
import { VotingThreshold } from '@/core/value-objects';

const votingService = new VotingService();

// Vote on multiple agent outputs
const agentOutputs = [
  await agent1.execute(input),
  await agent2.execute(input),
  await agent3.execute(input),
  await agent4.execute(input),
  await agent5.execute(input),
];

const result = votingService.voteOnOptions(
  agentOutputs,
  new JsonKeyGenerator(),
  VotingThreshold.simpleMajority()
);

if (result.isSuccess()) {
  const winner = result.getValue().getWinner();
  console.log('Consensus output:', winner);
}
```

## Integration with Multi-Agent System

The voting algorithm can be integrated into the existing multi-agent system to improve reliability:

### 1. Planning Phase
Use voting to achieve consensus on the strategic plan:

```typescript
const votingWrapper = new VotingAgentWrapper();
const planResult = await votingWrapper.executePlannerWithVoting(
  taskPlanner,
  plannerInput,
  { threshold: VotingThreshold.default() }
);
```

### 2. Execution Phase
Use voting to validate critical actions:

```typescript
const executionResult = await votingWrapper.executeTaskWithVoting(
  taskExecutor,
  executorInput,
  { threshold: VotingThreshold.strongConsensus() }
);
```

### 3. Evaluation Phase
Use voting to achieve consensus on task completion:

```typescript
// Collect multiple evaluations
const evaluations = await Promise.all([
  evaluator.evaluate(task1),
  evaluator.evaluate(task2),
  evaluator.evaluate(task3),
]);

// Vote on the evaluations
const consensusResult = votingService.voteOnOptions(
  evaluations,
  new JsonKeyGenerator()
);
```

## Configuration

### Voting Thresholds

Choose the appropriate threshold based on your reliability requirements:

- **Simple Majority (k=1)**: Fast, requires minimal consensus
- **Default (k=2)**: Balanced reliability and speed
- **Strong Consensus (k=3)**: High reliability, slower

### Max Attempts

Configure maximum attempts to balance reliability vs cost:

```typescript
{
  threshold: VotingThreshold.default(),
  maxAttempts: 50  // Adjust based on your needs
}
```

Lower max attempts = faster but may fail to converge
Higher max attempts = more reliable but higher cost

## Benefits

1. **Reduced Hallucinations**: Multiple samples reduce the chance of random errors
2. **Improved Reliability**: Consensus mechanism ensures consistent outputs
3. **Configurable Confidence**: Adjust threshold based on task criticality
4. **Red Flag Filtering**: Invalid responses are automatically rejected
5. **Transparent Metrics**: Get confidence scores and voting statistics

## Testing

Run the voting algorithm tests:

```bash
# Run all voting tests
npm test -- --testPathPattern=voting

# Run specific test file
npm test -- src/core/__tests__/domain-services/voting-service.test.ts

# Run with coverage
npm test -- --coverage --testPathPattern=voting
```

## Performance Considerations

1. **Cost**: Voting requires multiple LLM calls, increasing API costs
2. **Latency**: Multiple samples increase response time
3. **Convergence**: Very high thresholds may fail to converge
4. **Trade-offs**: Balance reliability needs against cost and latency

## Future Enhancements

1. **Adaptive Thresholds**: Dynamically adjust threshold based on task complexity
2. **Weighted Voting**: Give more weight to higher-confidence samples
3. **Early Termination**: Stop early if confidence is very high
4. **Batch Sampling**: Parallel sampling to reduce latency
5. **Learning**: Track which thresholds work best for different task types
