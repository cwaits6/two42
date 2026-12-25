import type { EventLocationsBackend, LocationSuggestion } from "@/data/eventLocations";

const SUGGESTIONS: LocationSuggestion[] = [
  { id: "demo-oak-street", text: "200 Oak Street, Springfield, IL, USA", main: "200 Oak Street", secondary: "Springfield, IL, USA" },
  { id: "demo-oak-avenue", text: "200 Oak Avenue, Riverton, IL, USA", main: "200 Oak Avenue", secondary: "Riverton, IL, USA" },
];
const ADDRESSES: Record<string, string> = {
  "demo-oak-street": "200 Oak St, Springfield, IL 62701, USA",
  "demo-oak-avenue": "200 Oak Ave, Riverton, IL 62561, USA",
};

/** Suggestions for text that starts "200 Oak" and for nothing else, and no map: the demo asks no outside service. */
export function createDemoEventLocations(): EventLocationsBackend {
  return {
    suggestLocations: async (input) => (input.trim().toLowerCase().startsWith("200 oak") ? SUGGESTIONS : []),
    locationAddress: async (id) => ADDRESSES[id] ?? null,
    locationMap: async () => null,
  };
}
