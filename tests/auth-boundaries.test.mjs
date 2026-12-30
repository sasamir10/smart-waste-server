import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { URL } from "node:url";
import test from "node:test";
import { app } from "../dist/app.js";
import { customerProfileInput } from "../dist/validators/profile.js";

function getResponse(url, method = "GET", data) {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method,
        headers: data ? { "Content-Type": "application/json" } : undefined,
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => {
          try {
            resolve({
              status: response.statusCode,
              body: JSON.parse(body),
            });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    request.on("error", reject);
    if (data) request.write(JSON.stringify(data));
    request.end();
  });
}

test("public profile provisioning cannot accept a privileged role", () => {
  assert.equal(
    customerProfileInput.safeParse({ phone: "0123456789" }).success,
    true,
  );
  for (const role of ["ADMIN", "OPERATOR", "CUSTOMER"]) {
    assert.equal(
      customerProfileInput.safeParse({ phone: "0123456789", role }).success,
      false,
    );
  }
});

test("all protected route groups reject requests without a bearer token", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
  const requests = [
    getResponse(`${baseUrl}/me/profile`),
    getResponse(`${baseUrl}/me/requests`),
    getResponse(`${baseUrl}/admin/categories`),
    getResponse(`${baseUrl}/admin/requests`),
    getResponse(
      `${baseUrl}/admin/requests/507f1f77bcf86cd799439011/recycling/complete`,
      "POST",
      {},
    ),
    getResponse(`${baseUrl}/operator/requests`),
    getResponse(`${baseUrl}/requests`, "POST", {}),
    getResponse(`${baseUrl}/me/profile`, "POST", {
      phone: "0123456789",
      role: "ADMIN",
    }),
  ];

  for (const response of await Promise.all(requests)) {
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, "AUTHENTICATION_REQUIRED");
  }
});
