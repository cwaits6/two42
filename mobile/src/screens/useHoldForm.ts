/** On the iPhone a form can be left while it saves, as before. */
export function useHoldForm(_busy: boolean, _limitMs?: number): void {}

/** The top bar options that hide the iPhone's back arrow on a page that can't be left while `busy`. */
export function arrowWhile(busy: boolean): { headerBackVisible?: boolean } {
  return { headerBackVisible: !busy };
}
