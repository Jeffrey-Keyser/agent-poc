import { VotingThreshold } from '../../../value-objects/voting/voting-threshold';

describe('VotingThreshold', () => {
  describe('create', () => {
    it('should create a valid threshold', () => {
      const result = VotingThreshold.create(2);

      expect(result.isSuccess()).toBe(true);
      expect(result.getValue().getValue()).toBe(2);
    });

    it('should reject non-integer values', () => {
      const result = VotingThreshold.create(2.5);

      expect(result.isFailure()).toBe(true);
      expect(result.getError()).toContain('integer');
    });

    it('should reject values less than 1', () => {
      const result = VotingThreshold.create(0);

      expect(result.isFailure()).toBe(true);
      expect(result.getError()).toContain('at least 1');
    });

    it('should reject values greater than 100', () => {
      const result = VotingThreshold.create(101);

      expect(result.isFailure()).toBe(true);
      expect(result.getError()).toContain('cannot exceed 100');
    });

    it('should accept boundary values', () => {
      const min = VotingThreshold.create(1);
      const max = VotingThreshold.create(100);

      expect(min.isSuccess()).toBe(true);
      expect(max.isSuccess()).toBe(true);
    });
  });

  describe('factory methods', () => {
    it('should create default threshold', () => {
      const threshold = VotingThreshold.default();
      expect(threshold.getValue()).toBe(2);
    });

    it('should create simple majority threshold', () => {
      const threshold = VotingThreshold.simpleMajority();
      expect(threshold.getValue()).toBe(1);
    });

    it('should create strong consensus threshold', () => {
      const threshold = VotingThreshold.strongConsensus();
      expect(threshold.getValue()).toBe(3);
    });
  });

  describe('equals', () => {
    it('should return true for equal thresholds', () => {
      const t1 = VotingThreshold.create(5).getValue();
      const t2 = VotingThreshold.create(5).getValue();

      expect(t1.equals(t2)).toBe(true);
    });

    it('should return false for different thresholds', () => {
      const t1 = VotingThreshold.create(5).getValue();
      const t2 = VotingThreshold.create(3).getValue();

      expect(t1.equals(t2)).toBe(false);
    });
  });
});
