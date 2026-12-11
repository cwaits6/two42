// Lets plain Node import two42's own TypeScript, so a recorder asks a provider
// exactly what the app asks. It resolves the `@/` alias and the extensionless
// imports the app's bundler resolves, and compiles each file with the
// TypeScript the repo pins: Node's own type stripping refuses parameter
// properties, which the shared code uses.
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    const from = context.parentURL?.startsWith("file:") ? fileURLToPath(context.parentURL) : null;
    const base = specifier.startsWith("@/")
      ? join(ROOT, specifier.slice(2))
      : specifier.startsWith(".") && from?.endsWith(".ts")
        ? join(dirname(from), specifier)
        : null;
    if (base) {
      for (const candidate of [base, `${base}.ts`, join(base, "index.ts")]) {
        if (/\.[cm]?[jt]s$/.test(candidate) && existsSync(candidate)) return nextResolve(pathToFileURL(candidate).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:") || !url.endsWith(".ts") || url.includes("/node_modules/")) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});
