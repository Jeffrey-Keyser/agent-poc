import { VoteCount } from '../../../value-objects/voting/vote-count';

describe('VoteCount', () => {
  describe('create', () => {
    it('should create an empty vote count', () => {
      const voteCount = VoteCount.create<string>();

      expect(voteCount.getTotalVotes()).toBe(0);
      expect(voteCount.getLeader()).toBeNull();
    });
  });

  describe('addVote', () => {
    it('should add a vote for an option', () => {
      const voteCount = VoteCount.create<string>();
      const updated = voteCount.addVote('option1', 'value1');

      expect(updated.getCount('option1')).toBe(1);
      expect(updated.getTotalVotes()).toBe(1);
    });

    it('should increment vote count for existing option', () => {
      let voteCount = VoteCount.create<string>();
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option1', 'value1');

      expect(voteCount.getCount('option1')).toBe(2);
      expect(voteCount.getTotalVotes()).toBe(2);
    });

    it('should track multiple different options', () => {
      let voteCount = VoteCount.create<string>();
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option2', 'value2');
      voteCount = voteCount.addVote('option1', 'value1');

      expect(voteCount.getCount('option1')).toBe(2);
      expect(voteCount.getCount('option2')).toBe(1);
      expect(voteCount.getTotalVotes()).toBe(3);
    });
  });

  describe('getLeader', () => {
    it('should return null when no votes', () => {
      const voteCount = VoteCount.create<string>();
      expect(voteCount.getLeader()).toBeNull();
    });

    it('should return the option with most votes', () => {
      let voteCount = VoteCount.create<string>();
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option2', 'value2');
      voteCount = voteCount.addVote('option1', 'value1');

      const leader = voteCount.getLeader();
      expect(leader).not.toBeNull();
      expect(leader!.key).toBe('option1');
      expect(leader!.count).toBe(2);
      expect(leader!.option).toBe('value1');
    });
  });

  describe('getSecondHighestCount', () => {
    it('should return 0 when no votes', () => {
      const voteCount = VoteCount.create<string>();
      expect(voteCount.getSecondHighestCount()).toBe(0);
    });

    it('should return 0 when only one option has votes', () => {
      let voteCount = VoteCount.create<string>();
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option1', 'value1');

      expect(voteCount.getSecondHighestCount()).toBe(0);
    });

    it('should return second highest vote count', () => {
      let voteCount = VoteCount.create<string>();
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option2', 'value2');
      voteCount = voteCount.addVote('option2', 'value2');
      voteCount = voteCount.addVote('option3', 'value3');

      expect(voteCount.getSecondHighestCount()).toBe(2);
    });
  });

  describe('hasWinner', () => {
    it('should return false when no votes', () => {
      const voteCount = VoteCount.create<string>();
      expect(voteCount.hasWinner(2)).toBe(false);
    });

    it('should return true when leader has sufficient margin', () => {
      let voteCount = VoteCount.create<string>();
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option2', 'value2');

      // Leader has 3 votes, second has 1, margin is 2
      // With threshold=2, need 3 >= 2 + 1 = true
      expect(voteCount.hasWinner(2)).toBe(true);
    });

    it('should return false when leader does not have sufficient margin', () => {
      let voteCount = VoteCount.create<string>();
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option2', 'value2');

      // Leader has 2 votes, second has 1, margin is 1
      // With threshold=2, need 2 >= 2 + 1 = false
      expect(voteCount.hasWinner(2)).toBe(false);
    });

    it('should work with threshold=1 (simple majority)', () => {
      let voteCount = VoteCount.create<string>();
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option1', 'value1');
      voteCount = voteCount.addVote('option2', 'value2');

      // Leader has 2, second has 1, need 2 >= 1 + 1 = true
      expect(voteCount.hasWinner(1)).toBe(true);
    });
  });
});
