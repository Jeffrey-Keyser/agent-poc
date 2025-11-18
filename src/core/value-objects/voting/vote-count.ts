/**
 * VoteCount Value Object
 * Represents the count of votes for different options in a voting round
 */
export class VoteCount<T = any> {
  private readonly counts: Map<string, number>;
  private readonly options: Map<string, T>;

  private constructor(counts: Map<string, number>, options: Map<string, T>) {
    this.counts = counts;
    this.options = options;
  }

  /**
   * Create a new VoteCount with zero votes
   */
  static create<T>(): VoteCount<T> {
    return new VoteCount<T>(new Map(), new Map());
  }

  /**
   * Add a vote for an option
   */
  addVote(optionKey: string, option: T): VoteCount<T> {
    const newCounts = new Map(this.counts);
    const newOptions = new Map(this.options);

    newCounts.set(optionKey, (this.counts.get(optionKey) || 0) + 1);
    newOptions.set(optionKey, option);

    return new VoteCount(newCounts, newOptions);
  }

  /**
   * Get the count for a specific option
   */
  getCount(optionKey: string): number {
    return this.counts.get(optionKey) || 0;
  }

  /**
   * Get the option with the maximum votes
   */
  getLeader(): { key: string; count: number; option: T } | null {
    let maxKey: string | null = null;
    let maxCount = 0;

    for (const [key, count] of this.counts.entries()) {
      if (count > maxCount) {
        maxCount = count;
        maxKey = key;
      }
    }

    if (maxKey === null) {
      return null;
    }

    return {
      key: maxKey,
      count: maxCount,
      option: this.options.get(maxKey)!,
    };
  }

  /**
   * Get the second highest vote count (max of all non-leader options)
   */
  getSecondHighestCount(): number {
    const leader = this.getLeader();
    if (!leader) return 0;

    let secondMax = 0;
    for (const [key, count] of this.counts.entries()) {
      if (key !== leader.key && count > secondMax) {
        secondMax = count;
      }
    }

    return secondMax;
  }

  /**
   * Check if leader has sufficient margin over others
   * Returns true if leader count >= threshold + max(other counts)
   */
  hasWinner(threshold: number): boolean {
    const leader = this.getLeader();
    if (!leader) return false;

    const secondHighest = this.getSecondHighestCount();
    return leader.count >= threshold + secondHighest;
  }

  /**
   * Get all vote counts
   */
  getCounts(): ReadonlyMap<string, number> {
    return this.counts;
  }

  /**
   * Get all options
   */
  getOptions(): ReadonlyMap<string, T> {
    return this.options;
  }

  /**
   * Get total number of votes cast
   */
  getTotalVotes(): number {
    let total = 0;
    for (const count of this.counts.values()) {
      total += count;
    }
    return total;
  }
}
