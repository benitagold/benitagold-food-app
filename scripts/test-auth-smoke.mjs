const baseUrl = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const managerPassword = process.env.MANAGER_PASSWORD;
if (!managerPassword) throw new Error("MANAGER_PASSWORD is required for the isolated CI auth test.");

async function post(path, body, headers = {}) {
  const response = await fetch(baseUrl + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}

const configResponse = await fetch(baseUrl + "/api/auth/config", { cache: "no-store" });
const config = await configResponse.json();
if (!configResponse.ok || !config.ok) throw new Error(config.error || "Auth config endpoint failed.");
if (config.mode !== "employee") {
  console.log("Employee auth smoke test skipped: AUTH_MODE is not employee.");
  process.exit(0);
}

const testEmployee = {
  name: "CI Test Employee",
  phone: "09123456789",
  username: "ci-test-user",
  employeePassword: "CI-Test-Password-2026!",
};
const created = await post("/api/admin/employees", {
  password: managerPassword,
  action: "create",
  ...testEmployee,
});
if (!created.response.ok || !created.payload.ok) {
  throw new Error("Could not create isolated CI employee: " + (created.payload.error || created.response.status));
}

let cookie = "";
try {
  const login = await post("/api/auth/login", {
    username: testEmployee.username,
    password: testEmployee.employeePassword,
  });
  if (!login.response.ok || !login.payload.ok) throw new Error("Employee login failed.");
  cookie = (login.response.headers.get("set-cookie") || "").split(";")[0];
  if (!cookie) throw new Error("Employee login did not set a session cookie.");

  const sessionResponse = await fetch(baseUrl + "/api/auth/session", {
    headers: { Cookie: cookie },
    cache: "no-store",
  });
  const session = await sessionResponse.json();
  if (!sessionResponse.ok || session.authenticated !== true || session.user?.phone !== testEmployee.phone) {
    throw new Error("Authenticated employee session could not be read.");
  }

  const disabled = await post("/api/admin/employees", {
    password: managerPassword,
    action: "set-active",
    phone: testEmployee.phone,
    active: false,
  });
  if (!disabled.response.ok || !disabled.payload.ok) throw new Error("Could not disable isolated CI employee.");

  const afterDisableResponse = await fetch(baseUrl + "/api/auth/session", {
    headers: { Cookie: cookie },
    cache: "no-store",
  });
  const afterDisable = await afterDisableResponse.json();
  if (!afterDisableResponse.ok || afterDisable.authenticated !== false) {
    throw new Error("Disabling an employee did not invalidate the existing session.");
  }

  console.log("Employee password login, signed session, and session invalidation: PASS");
} finally {
  await post("/api/admin/employees", {
    password: managerPassword,
    action: "set-active",
    phone: testEmployee.phone,
    active: false,
  }).catch(() => {});
}
