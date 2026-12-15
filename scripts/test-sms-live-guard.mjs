import assert from "node:assert/strict";
import { sendPreviewTestSms, sendSms, sendVerificationCode } from "../lib/sms.ts";

let networkRequests = 0;
let lastRequest;
globalThis.fetch = async (url, init) => {
  networkRequests += 1;
  lastRequest = { url: String(url), init };
  return new Response(JSON.stringify({ status: "success", data: 12345 }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

process.env.SMS_PROVIDER = "iranpayamak";
process.env.IRANPAYAMAK_API_KEY = "ci-only-fake-api-key";
process.env.IRANPAYAMAK_LINE_NUMBER = "300000000";
process.env.SMS_TEST_ALLOWED_TO = "09000000000";
process.env.VERCEL_ENV = "preview";
process.env.SMS_MODE = "mock";
process.env.SMS_LIVE_TEST_ENABLED = "false";

const deniedWhenDisabled = await sendPreviewTestSms({
  to: "09000000000",
  message: "CI should not send",
});
assert.equal(deniedWhenDisabled.ok, false);
assert.equal(networkRequests, 0);

process.env.SMS_LIVE_TEST_ENABLED = "true";
const deniedWrongRecipient = await sendPreviewTestSms({
  to: "09000000000",
  message: "CI should not send",
});
assert.equal(deniedWrongRecipient.ok, false);
assert.equal(networkRequests, 0);

const blockedOtp = await sendVerificationCode("09000000000", "123456");
assert.equal(blockedOtp.ok, false);
assert.equal(networkRequests, 0);

const normalMock = await sendSms({
  to: "09000000000",
  message: "normal preview path stays mock",
});
assert.equal(normalMock.ok, true);
assert.equal(normalMock.simulated, true);
assert.equal(networkRequests, 0);

const allowed = await sendPreviewTestSms({
  to: "09000000000",
  message: "explicit live test route",
});
assert.equal(allowed.ok, true);
assert.equal(allowed.statusCode, 200);
assert.equal(networkRequests, 1);
assert.equal(lastRequest.url, "https://api.iranpayamak.com/ws/v1/sms/simple");
assert.deepEqual(JSON.parse(lastRequest.init.body).recipients, ["09000000000"]);

process.env.VERCEL_ENV = "production";
const deniedInProduction = await sendPreviewTestSms({
  to: "09000000000",
  message: "production must deny preview test path",
});
assert.equal(deniedInProduction.ok, false);
assert.equal(networkRequests, 1);

console.log("Preview live SMS test gate and provider stub: PASS (no real SMS sent in CI)");
