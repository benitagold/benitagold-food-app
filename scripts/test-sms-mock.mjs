import assert from "node:assert/strict";
import { sendSms, sendVerificationCode } from "../lib/sms.ts";

let networkRequests = 0;
globalThis.fetch = async () => {
  networkRequests += 1;
  throw new Error("Network fetch must never run during the SMS mock test.");
};

process.env.VERCEL_ENV = "preview";
process.env.SMS_MODE = "mock";
const simulated = await sendSms({ to: "PREVIEW-ONLY-NO-RECIPIENT", message: "Preview SMS simulation" });
assert.equal(simulated.ok, true);
assert.equal(simulated.simulated, true);
assert.equal(simulated.statusCode, 200);
assert.equal((simulated.raw as { providerContacted?: boolean }).providerContacted, false);
assert.equal(networkRequests, 0);

// OTP delivery remains blocked outside Production; mock mode must not pretend
// that a verification code was delivered to a phone.
const otp = await sendVerificationCode("09000000000", "123456");
assert.equal(otp.ok, false);
assert.equal(otp.simulated, undefined);
assert.equal(networkRequests, 0);

// Without the explicit Preview mock flag, non-production SMS stays blocked.
process.env.SMS_MODE = "off";
const blocked = await sendSms({ to: "PREVIEW-ONLY-NO-RECIPIENT", message: "Blocked test" });
assert.equal(blocked.ok, false);
assert.equal(blocked.simulated, undefined);
assert.equal(networkRequests, 0);

// Production must ignore SMS_MODE=mock. Missing provider credentials make the
// call fail before any network request, proving it did not enter mock mode.
process.env.VERCEL_ENV = "production";
process.env.SMS_MODE = "mock";
delete process.env.IRANPAYAMAK_LINE_NUMBER;
delete process.env.IRANPAYAMAK_API_KEY;
const production = await sendSms({ to: "09000000000", message: "Production guard test" });
assert.equal(production.ok, false);
assert.equal(production.simulated, undefined);
assert.equal(networkRequests, 0);

console.log("SMS Preview mock, OTP restriction, and Production isolation: PASS");
