import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { displayName } from "@/shared/names";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Empty } from "@/ui/States";

import { useAboutDraft } from "./AboutDraft";

/** One Leadership entry's title and bio. Done keeps them in the draft; nothing is stored until Save. */
export function EditLeader({ profileId }: { profileId: string }) {
  const draft = useAboutDraft();
  const router = useRouter();
  const entry = draft.leaders.find((l) => l.profile_id === profileId);
  const [title, setTitle] = useState(entry?.title ?? "");
  const [bio, setBio] = useState(entry?.bio ?? "");
  const typing = !!entry && (title.trim() !== entry.title || bio.trim() !== entry.bio);
  const { setLeaderTyping } = draft;

  useEffect(() => {
    setLeaderTyping(typing);
  }, [setLeaderTyping, typing]);
  useEffect(() => () => setLeaderTyping(false), [setLeaderTyping]);

  function done() {
    draft.editLeader(profileId, title.trim(), bio.trim());
    router.back();
  }

  return (
    <>
      <Stack.Screen options={{ title: entry ? displayName(draft.person(profileId)) : "Leadership" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" hidden={!entry} onPress={done}>
          Done
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        {entry ? (
          <Card>
            <Field
              label="Title"
              value={title}
              onChangeText={setTitle}
              placeholder="Co-leader, Coordinator"
              testID="about-leader-title"
            />
            <Field
              label="Bio"
              value={bio}
              onChangeText={setBio}
              placeholder="A few sentences about this member."
              multiline
              testID="about-leader-bio"
            />
          </Card>
        ) : (
          <Empty message="This person is no longer on the Leadership list." />
        )}
      </Screen>
    </>
  );
}
