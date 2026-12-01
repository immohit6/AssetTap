import { scan } from "./secret-scan.mjs";

const problems = scan(process.cwd());
if (problems.length > 0) {
  console.error("Server-only secret check FAILED:\n" + problems.map((p) => `  - ${p}`).join("\n"));
  process.exit(1);
}
console.log("Server-only secret check passed.");
