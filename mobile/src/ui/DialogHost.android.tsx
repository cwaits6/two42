import { AlertDialog, Column, FlowRow, Host, Text, TextButton } from "@expo/ui/jetpack-compose";
import { defaultMinSize, fillMaxWidth, testID, verticalScroll } from "@expo/ui/jetpack-compose/modifiers";
import { StyleSheet } from "react-native";

import { useStore } from "@/shared/store";
import { ANDROID_TARGET, fonts, space, type } from "@/theme/tokens";
import { useScheme } from "@/theme/useScheme";

import { dialogRequests, type DialogRequest } from "./dialog.android";
import { composeColors } from "./material";

/** Draws the dialog `showDialog` asks for, over whatever screen is open; the next one waits for its answer. */
export function DialogHost() {
  const [request] = useStore(dialogRequests);
  return request ? <Dialog key={request.id} request={request} /> : null;
}

/**
 * The title is in the text slot with the message: that slot alone gives up
 * height to the buttons, so at large text the words scroll and the buttons
 * stay in view. The title's own slot does neither.
 */
function Dialog({ request }: { request: DialogRequest }) {
  const { scheme, values } = useScheme();
  const { title, message, buttons, cancelable } = request;
  return (
    <Host colorScheme={scheme} colorOverrides={composeColors(values)} style={styles.host}>
      <AlertDialog
        colors={{ containerColor: values.card, textContentColor: values.espresso }}
        properties={{ dismissOnBackPress: cancelable, dismissOnClickOutside: cancelable }}
        onDismissRequest={() => {
          if (cancelable) request.answer();
        }}
      >
        <AlertDialog.Text>
          <Column verticalArrangement={{ spacedBy: space.md }} modifiers={[fillMaxWidth(), verticalScroll()]}>
            {title ? (
              <Text color={values.espresso} style={{ ...words(type.heading), fontFamily: fonts.semibold }}>
                {title}
              </Text>
            ) : null}
            {message ? (
              <Text color={values.subtle} style={words(type.callout)}>
                {message}
              </Text>
            ) : null}
          </Column>
        </AlertDialog.Text>
        <AlertDialog.ConfirmButton>
          <FlowRow horizontalArrangement="end">
            {buttons.map(({ text, style }, index) => (
              <TextButton
                key={index}
                onClick={() => request.answer(index)}
                modifiers={[defaultMinSize({ minWidth: ANDROID_TARGET, minHeight: ANDROID_TARGET }), testID(`dialog-button-${index}`)]}
              >
                <Text color={style === "destructive" ? values.danger : values.clayText} style={words(type.label)}>
                  {text ?? "OK"}
                </Text>
              </TextButton>
            ))}
          </FlowRow>
        </AlertDialog.ConfirmButton>
      </AlertDialog>
    </Host>
  );
}

const words = ({ fontFamily, fontSize, lineHeight }: { fontFamily: string; fontSize: number; lineHeight: number }) => ({ fontFamily, fontSize, lineHeight });

// The dialog has its own window, so the view that holds it takes no room on the page.
const styles = StyleSheet.create({ host: { position: "absolute" } });
