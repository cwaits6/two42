import { SymbolView } from "expo-symbols";

import { requestsWaiting } from "@/shared/requestsWaiting";
import { colors } from "@/theme/tokens";
import { Row } from "@/ui/Row";

import { REQUESTS_ROUTE } from "./sections";

/** Home's To do line for a church admin with requests waiting: it opens Requests, with the profile menu beneath. */
export function ChurchToDoRow({ waiting, onOpen }: { waiting: number; onOpen: (target: { app: string; anchored: true }) => void }) {
  return (
    <Row
      label="Church requests"
      detail={requestsWaiting(waiting)}
      leading={<SymbolView name="building.columns" size={22} tintColor={colors.clayText} />}
      onPress={() => onOpen({ app: REQUESTS_ROUTE, anchored: true })}
      testID="todo-church-requests"
    />
  );
}
