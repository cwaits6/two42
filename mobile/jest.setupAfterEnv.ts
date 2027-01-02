import { pageMemory } from "@/shared/pageMemory";

// What one test's pages kept must not show in the next one's first frame.
afterEach(() => pageMemory.clear());
