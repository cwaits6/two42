import { Icon, Row, Text, type ModalBottomSheetRef } from "@expo/ui/jetpack-compose";
import { clickable, defaultMinSize, fillMaxWidth, padding, selectable, weight } from "@expo/ui/jetpack-compose/modifiers";
import { useRef } from "react";

import { useStore } from "@/shared/store";
import { fonts, space, type } from "@/theme/tokens";
import { useScheme } from "@/theme/useScheme";

import { sheetRequest, type SheetRequest } from "./actionSheet.android";
import { MATERIAL_ITEM } from "./material";
import { MaterialSheet } from "./MaterialSheet.android";
import { TOOLBAR_IMAGES } from "./toolbarImages.android";

/** Draws the sheet `showActionSheet` asks for, over whatever screen is open. */
export function ActionSheetHost() {
  const request = useStore(sheetRequest);
  return request ? <ChoiceSheet key={request.id} request={request} /> : null;
}

/** The choices in their order, then Cancel, wherever the iPhone's sheet was given it. */
function rows({ options, cancelButtonIndex, destructiveButtonIndex, selectedIndex }: SheetRequest["options"]) {
  const destructive = [destructiveButtonIndex ?? []].flat();
  const all = options.map((label, index) => ({
    label,
    index,
    destructive: destructive.includes(index),
    // Undefined on a list of actions, where no row is a value to choose.
    selected: selectedIndex === undefined || index === cancelButtonIndex ? undefined : index === selectedIndex,
  }));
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
      {rows(request.options).map(({ label, index, destructive, selected }) => (
        <Choice
          key={index}
          label={label}
          color={destructive ? values.danger : values.espresso}
          checkColor={values.clayText}
          selected={selected}
          onPress={() => void choose(index)}
        />
      ))}
    </MaterialSheet>
  );
}

function Choice({
  label,
  color,
  checkColor,
  selected,
  onPress,
}: {
  label: string;
  color: string;
  checkColor: string;
  selected: boolean | undefined;
  onPress: () => void;
}) {
  return (
    <Row
      verticalAlignment="center"
      modifiers={[
        fillMaxWidth(),
        // TalkBack says which value is chosen only from a selectable row.
        selected === undefined ? clickable(onPress) : selectable(selected, onPress, "radioButton"),
        defaultMinSize({ minHeight: MATERIAL_ITEM }),
        padding(space.xl, space.md, space.xl, space.md),
      ]}
    >
      <Text color={color} style={style(type.body)} modifiers={selected ? [weight(1), padding(0, 0, space.md, 0)] : [weight(1)]}>
        {label}
      </Text>
      {selected ? <Icon source={TOOLBAR_IMAGES.checkCircle} size={CHECK_SIZE} tint={checkColor} /> : null}
    </Row>
  );
}

/** Padding on the icon itself would be taken out of this size, so the space beside it is the label's. */
const CHECK_SIZE = 24;

const style = (
  { fontFamily, fontSize, lineHeight }: { fontFamily: string; fontSize: number; lineHeight: number },
  family = fontFamily,
) => ({ fontFamily: family, fontSize, lineHeight });
