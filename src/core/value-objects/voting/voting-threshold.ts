import { Result } from '../../entities/result';

/**
 * VotingThreshold Value Object
 * Represents the k parameter in the voting algorithm
 * The margin by which the leader must exceed other options
 */
export class VotingThreshold {
  private constructor(private readonly value: number) {}

  /**
   * Create a new VotingThreshold
   * @param value - The threshold value (k in the algorithm, must be >= 1)
   */
  static create(value: number): Result<VotingThreshold> {
    if (!Number.isInteger(value)) {
      return Result.fail('Voting threshold must be an integer');
    }

    if (value < 1) {
      return Result.fail('Voting threshold must be at least 1');
    }

    if (value > 100) {
      return Result.fail('Voting threshold cannot exceed 100');
    }

    return Result.ok(new VotingThreshold(value));
  }

  /**
   * Create a default threshold (k=2, requiring 2 more votes than any other option)
   */
  static default(): VotingThreshold {
    return new VotingThreshold(2);
  }

  /**
   * Create a simple majority threshold (k=1)
   */
  static simpleMajority(): VotingThreshold {
    return new VotingThreshold(1);
  }

  /**
   * Create a strong consensus threshold (k=3)
   */
  static strongConsensus(): VotingThreshold {
    return new VotingThreshold(3);
  }

  getValue(): number {
    return this.value;
  }

  equals(other: VotingThreshold): boolean {
    return this.value === other.value;
  }

  toString(): string {
    return `VotingThreshold(${this.value})`;
  }
}
