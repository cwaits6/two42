// Account deletion for the demo backend. Each store that holds something per account adds what
// deleting one does to it, so the one `run` reaches every store, including one added later.

/** A fund the deleted account receives: it passes to `recipientId`, or waits for a leader to choose one. */
export type DemoFundOutcome = { name: string; groupId: string; recipientId: string | null };

export type DemoDeletions = {
  /** Removes, or keeps without the account, what this store holds for it, as deletionCopy says. */
  onDelete(forget: (profileId: string) => void): void;
  /** For the store holding funds: what deleting the account would do to each it receives. */
  onFunds(read: (profileId: string) => DemoFundOutcome[]): void;
};

export function createDemoDeletions(): DemoDeletions & {
  run(profileId: string): void;
  funds(profileId: string): DemoFundOutcome[];
} {
  const forgets: ((profileId: string) => void)[] = [];
  const reads: ((profileId: string) => DemoFundOutcome[])[] = [];
  return {
    onDelete: (forget) => void forgets.push(forget),
    onFunds: (read) => void reads.push(read),
    run(profileId) {
      for (const forget of forgets) forget(profileId);
    },
    funds: (profileId) => reads.flatMap((read) => read(profileId)),
  };
}

export type DemoDeletionRoutine = ReturnType<typeof createDemoDeletions>;
