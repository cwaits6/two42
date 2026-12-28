import { Row, Text, type ModalBottomSheetRef } from "@expo/ui/jetpack-compose";
import { clickable, defaultMinSize, fillMaxWidth, padding } from "@expo/ui/jetpack-compose/modifiers";
import { useRef } from "react";

import { useStore } from "@/shared/store";
import { fonts, space, type } from "@/theme/tokens";
import { useScheme } from "@/theme/useScheme";

import { sheetRequest, type SheetRequest } from "./actionSheet.android";
import { MATERIAL_ITEM } from "./material";
import { MaterialSheet } from "./MaterialSheet.android";

/** Draws the sheet `showActionSheet` asks for, over whatever screen is open. */
export function ActionSheetHost() {
  const request = useStore(sheetRequest);
  return request ? <ChoiceSheet key={request.id} request={request} /> : null;
}

/** The choices in their order, then Cancel, wherever the iPhone's sheet was given it. */
function rows({ options, cancelButtonIndex, destructiveButtonIndex }: SheetRequest["options"]) {
  const destructive = [destructiveButtonIndex ?? []].flat();
  const all = options.map((label, index) => ({ label, index, destructive: destructive.includes(index) }));
  const cancel = all.filter((row) => row.index === cancelButtonIndex);
  return [...all.filter((row) => row.index !== cancelButtonIndex), ...cancel];
}

function ChoiceSheet({ request }: { request: SheetRequest }) {
  const { values } = useScheme();
  const sheet = useRef<ModalBottomSheetRef>(null);
  const chosen = useRef<number | undefined>(undefined);
  const { title, message } = request.options;

  // A choice can open a page, an alert or another sheet, so it runs once this sheet has closed.
  async function choose(index: number) {
    if (chosen.current !== undefined) return;
    chosen.current = index;
    try {
      await sheet.current?.hide();
    } finally {
      request.answer(index);
    }
  }

  return (
    <MaterialSheet ref={sheet} onDismiss={() => request.answer(chosen.current)}>
      {title ? (
        <Text color={values.espresso} style={style(type.heading, fonts.semibold)} modifiers={[padding(space.xl, 0, space.xl, space.sm)]}>
          {title}
        </Text>
      ) : null}
      {message ? (
        <Text color={values.muted} style={style(type.callout)} modifiers={[padding(space.xl, 0, space.xl, space.sm)]}>
          {message}
        </Text>
      ) : null}
      {rows(request.options).map(({ label, index, destructive }) => (
        <Choice key={index} label={label} color={destructive ? values.danger : values.espresso} onPress={() => void choose(index)} />
      ))}
    </MaterialSheet>
  );
}

function Choice({ label, color, onPress }: { label: string; color: string; onPress: () => void }) {
  return (
    <Row
      verticalAlignment="center"
      modifiers={[
        fillMaxWidth(),
        clickable(onPress),
        defaultMinSize({ minHeight: MATERIAL_ITEM }),
        padding(space.xl, space.md, space.xl, space.md),
      ]}
    >
      <Text color={color} style={style(type.body)}>
        {label}
      </Text>
    </Row>
  );
}

const style = (
  { fontFamily, fontSize, lineHeight }: { fontFamily: string; fontSize: number; lineHeight: number },
  family = fontFamily,
) => ({ fontFamily: family, fontSize, lineHeight });
