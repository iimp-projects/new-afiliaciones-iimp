import { it } from "vitest";
import { sendEmailPreviews } from "./send-email-previews";

it.runIf(process.env.SEND_TEST_EMAIL_PREVIEWS === "true")("envía previews sólo bajo autorización explícita", async () => {
  await sendEmailPreviews();
}, 60_000);
