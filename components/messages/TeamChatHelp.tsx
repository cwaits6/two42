/** What the Team chat switch does, wherever the switch is shown. */
export function TeamChatHelp({ id }: { id: string }) {
  return (
    <div id={id} className="space-y-2 text-base text-muted-foreground">
      <p>
        Gives everyone on the team one chat in the two42 app. Turning it off hides the chat and stops new messages;
        the messages already sent are kept and show again when you turn it back on.
      </p>
      <p>New members see messages from when they joined.</p>
    </div>
  );
}
