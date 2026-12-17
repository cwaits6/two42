/** One choice of an Add button that opens a menu. */
export type AddChoice = { label: string; onPress: () => void };

export type AddFabProps =
  | { label: string; onPress: () => void; choices?: undefined }
  | { label: string; choices: AddChoice[]; onPress?: undefined };

/** Android's floating Add button. The iPhone keeps Add in the top bar, so this draws nothing there. */
export function AddFab(_props: AddFabProps) {
  return null;
}
