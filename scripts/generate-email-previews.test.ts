import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { generateEmailPreviews } from "./generate-email-previews";

it("genera previews reales mediante EmailLayout", async () => {
  await generateEmailPreviews();
  const output = join(process.cwd(), "tmp", "email-previews");
  const payment = readFileSync(join(output, "10-pago-confirmado.html"), "utf8");
  const activation = readFileSync(join(output, "11-activacion-cuenta.html"), "utf8");
  expect(payment).toContain("PORTAL DE AFILIACIONES");
  expect(payment).toContain("Cuota anual: S/ 150.00");
  expect(payment).toContain("https://preview.example.invalid/images/logo-iimp.png");
  expect(activation).toContain("ACTIVAR MI CUENTA");
});
