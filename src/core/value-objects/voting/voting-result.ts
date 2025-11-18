/**
 * VotingResult Value Object
 * Represents the outcome of a voting round
 */
export class VotingResult<T> {
  private constructor(
    private readonly winner: T,
    private readonly winnerKey: string,
    private readonly votes: number,
    private readonly totalAttempts: number,
    private readonly secondHighestVotes: number
  ) {}

  static create<T>(
    winner: T,
    winnerKey: string,
    votes: number,
    totalAttempts: number,
    secondHighestVotes: number
  ): VotingResult<T> {
    return new VotingResult(winner, winnerKey, votes, totalAttempts, secondHighestVotes);
  }

  /**
   * Get the winning option
   */
  getWinner(): T {
    return this.winner;
  }

  /**
   * Get the key of the winning option
   */
  getWinnerKey(): string {
    return this.winnerKey;
  }

  /**
   * Get the number of votes the winner received
   */
  getVotes(): number {
    return this.votes;
  }

  /**
   * Get the total number of voting attempts (including rejected samples)
   */
  getTotalAttempts(): number {
    return this.totalAttempts;
  }

  /**
   * Get the vote margin (winner votes - second highest)
   */
  getMargin(): number {
    return this.votes - this.secondHighestVotes;
  }

  /**
   * Get the confidence score based on voting margin and total votes
   */
  getConfidence(): number {
    if (this.totalAttempts === 0) return 0;

    // Confidence based on:
    // 1. Margin of victory
    // 2. Proportion of votes for winner
    const marginScore = Math.min(this.getMargin() / 5, 1); // Normalize margin
    const proportionScore = this.votes / this.totalAttempts;

    return (marginScore * 0.6 + proportionScore * 0.4);
  }

  /**
   * Get the second highest vote count
   */
  getSecondHighestVotes(): number {
    return this.secondHighestVotes;
  }

  toString(): string {
    return `VotingResult(winner: ${this.winnerKey}, votes: ${this.votes}/${this.totalAttempts}, margin: ${this.getMargin()}, confidence: ${this.getConfidence().toFixed(2)})`;
  }
}
