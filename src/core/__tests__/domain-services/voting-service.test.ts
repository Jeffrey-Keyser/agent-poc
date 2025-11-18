import { VotingService, RedFlagValidator, ModelSampler, ResponseParser, OptionKeyGenerator, JsonKeyGenerator } from '../../domain-services/voting-service';
import { VotingThreshold } from '../../value-objects/voting/voting-threshold';

// Mock response type
interface MockResponse {
  action: string;
  nextState: number;
  valid: boolean;
}

// Mock validator
class MockValidator implements RedFlagValidator<MockResponse> {
  validate(response: MockResponse): string[] {
    if (!response.valid) {
      return ['Invalid response'];
    }
    return [];
  }
}

// Mock sampler that returns predefined responses
class MockSampler implements ModelSampler<number, MockResponse> {
  private callCount = 0;

  constructor(private responses: MockResponse[]) {}

  async sample(_state: number): Promise<MockResponse> {
    const response = this.responses[this.callCount % this.responses.length];
    this.callCount++;
    return response;
  }

  getCallCount(): number {
    return this.callCount;
  }
}

// Mock parser
class MockParser implements ResponseParser<MockResponse, string, number> {
  parseAction(response: MockResponse): string {
    return response.action;
  }

  parseNextState(response: MockResponse): number {
    return response.nextState;
  }
}

// Mock key generator for actions
class ActionKeyGenerator implements OptionKeyGenerator<string> {
  generateKey(option: string): string {
    return option;
  }
}

describe('VotingService', () => {
  let votingService: VotingService;

  beforeEach(() => {
    votingService = new VotingService();
  });

  describe('getVote', () => {
    it('should return valid response when first sample is valid', async () => {
      const sampler = new MockSampler([
        { action: 'click', nextState: 1, valid: true }
      ]);
      const validator = new MockValidator();
      const parser = new MockParser();

      const result = await votingService.getVote(0, sampler, parser, validator);

      expect(result.isSuccess()).toBe(true);
      expect(result.getValue().action).toBe('click');
      expect(result.getValue().nextState).toBe(1);
    });

    it('should retry when response has red flags', async () => {
      const sampler = new MockSampler([
        { action: 'invalid', nextState: 0, valid: false },
        { action: 'invalid', nextState: 0, valid: false },
        { action: 'click', nextState: 1, valid: true }
      ]);
      const validator = new MockValidator();
      const parser = new MockParser();

      const result = await votingService.getVote(0, sampler, parser, validator, 10);

      expect(result.isSuccess()).toBe(true);
      expect(result.getValue().action).toBe('click');
      expect(sampler.getCallCount()).toBe(3);
    });

    it('should fail after max retries', async () => {
      const sampler = new MockSampler([
        { action: 'invalid', nextState: 0, valid: false }
      ]);
      const validator = new MockValidator();
      const parser = new MockParser();

      const result = await votingService.getVote(0, sampler, parser, validator, 3);

      expect(result.isFailure()).toBe(true);
      expect(sampler.getCallCount()).toBe(3);
    });
  });

  describe('doVoting', () => {
    it('should return winner when threshold is met', async () => {
      // Sampler returns action1 3 times, action2 once
      const sampler = new MockSampler([
        { action: 'action1', nextState: 1, valid: true },
        { action: 'action1', nextState: 1, valid: true },
        { action: 'action2', nextState: 2, valid: true },
        { action: 'action1', nextState: 1, valid: true }
      ]);
      const validator = new MockValidator();
      const parser = new MockParser();
      const keyGen = new ActionKeyGenerator();
      const threshold = VotingThreshold.default(); // k=2

      const result = await votingService.doVoting(
        0,
        sampler,
        parser,
        validator,
        keyGen,
        { threshold, maxAttempts: 10 }
      );

      expect(result.isSuccess()).toBe(true);
      const votingResult = result.getValue();
      expect(votingResult.getWinner().action).toBe('action1');
      expect(votingResult.getVotes()).toBe(3);
      expect(votingResult.getMargin()).toBe(2); // 3 - 1
    });

    it('should skip invalid responses in voting', async () => {
      const sampler = new MockSampler([
        { action: 'invalid', nextState: 0, valid: false },
        { action: 'action1', nextState: 1, valid: true },
        { action: 'invalid', nextState: 0, valid: false },
        { action: 'action1', nextState: 1, valid: true },
        { action: 'action1', nextState: 1, valid: true }
      ]);
      const validator = new MockValidator();
      const parser = new MockParser();
      const keyGen = new ActionKeyGenerator();
      const threshold = VotingThreshold.simpleMajority(); // k=1

      const result = await votingService.doVoting(
        0,
        sampler,
        parser,
        validator,
        keyGen,
        { threshold, maxAttempts: 10 }
      );

      expect(result.isSuccess()).toBe(true);
      const votingResult = result.getValue();
      expect(votingResult.getWinner().action).toBe('action1');
      expect(votingResult.getVotes()).toBe(3);
    });

    it('should fail if max attempts reached without winner', async () => {
      // All responses are different, no consensus
      let counter = 0;
      const sampler: ModelSampler<number, MockResponse> = {
        sample: async () => ({
          action: `action${counter++}`,
          nextState: counter,
          valid: true
        })
      };
      const validator = new MockValidator();
      const parser = new MockParser();
      const keyGen = new ActionKeyGenerator();
      const threshold = VotingThreshold.create(5).getValue(); // Very high threshold

      const result = await votingService.doVoting(
        0,
        sampler,
        parser,
        validator,
        keyGen,
        { threshold, maxAttempts: 10 }
      );

      expect(result.isFailure()).toBe(true);
      expect(result.getError()).toContain('failed to converge');
    });
  });

  describe('voteOnOptions', () => {
    it('should select winner from provided options', async () => {
      const options = ['option1', 'option1', 'option1', 'option2'];
      const keyGen = new JsonKeyGenerator<string>();
      const threshold = VotingThreshold.simpleMajority();

      const result = await votingService.voteOnOptions(options, keyGen, threshold);

      expect(result.isSuccess()).toBe(true);
      const votingResult = result.getValue();
      expect(votingResult.getWinner()).toBe('option1');
      expect(votingResult.getVotes()).toBe(3);
    });

    it('should fail when no clear winner', async () => {
      const options = ['option1', 'option2'];
      const keyGen = new JsonKeyGenerator<string>();
      const threshold = VotingThreshold.create(5).getValue(); // Very high threshold

      const result = await votingService.voteOnOptions(options, keyGen, threshold);

      expect(result.isFailure()).toBe(true);
    });

    it('should fail with empty options', async () => {
      const options: string[] = [];
      const keyGen = new JsonKeyGenerator<string>();

      const result = await votingService.voteOnOptions(options, keyGen);

      expect(result.isFailure()).toBe(true);
      expect(result.getError()).toContain('No options');
    });
  });

  describe('JsonKeyGenerator', () => {
    it('should generate same key for equal objects', () => {
      const keyGen = new JsonKeyGenerator<any>();
      const obj1 = { a: 1, b: 2 };
      const obj2 = { a: 1, b: 2 };

      expect(keyGen.generateKey(obj1)).toBe(keyGen.generateKey(obj2));
    });

    it('should generate different keys for different objects', () => {
      const keyGen = new JsonKeyGenerator<any>();
      const obj1 = { a: 1, b: 2 };
      const obj2 = { a: 1, b: 3 };

      expect(keyGen.generateKey(obj1)).not.toBe(keyGen.generateKey(obj2));
    });
  });
});
