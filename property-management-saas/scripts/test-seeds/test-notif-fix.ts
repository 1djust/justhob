if (process.env.NODE_ENV === "production") {
  throw new Error("CRITICAL: Cannot run test scripts in production!");
}

import "dotenv/config";
import { app } from "../../apps/api/src/app";
import { prisma } from "../../apps/api/src/lib/database";

const TEST_EMAIL = process.env.TEST_TENANT_EMAIL;
const TEST_PASSWORD = process.env.TEST_TENANT_PASSWORD;

async function test(): Promise<void> {
  if (!TEST_EMAIL || !TEST_PASSWORD) {
    throw new Error(
      "Set TEST_TENANT_EMAIL and TEST_TENANT_PASSWORD in your environment before running this script.",
    );
  }

  const tenant = await prisma.user.findUnique({ where: { email: TEST_EMAIL } });
  if (!tenant) {
    throw new Error("Test tenant not found");
  }

  const response = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: tenant.email, password: TEST_PASSWORD },
  });

  if (response.statusCode !== 200) {
    console.error("Login failed");
    return;
  }

  const token = response.json().access_token || response.json().token;

  const notifsResp = await app.inject({
    method: "GET",
    url: "/api/notifications",
    headers: { authorization: `Bearer ${token}` },
  });

  const notifs = notifsResp.json().notifications || [];
  const unreadCount = notifs.filter(
    (n: { isRead: boolean }) => !n.isRead,
  ).length;
  console.log("Unread count BEFORE mark-all:", unreadCount);

  if (unreadCount > 0) {
    const readAllResp = await app.inject({
      method: "PATCH",
      url: "/api/notifications/read-all",
      headers: { authorization: `Bearer ${token}` },
    });
    console.log("Mark all read status:", readAllResp.statusCode);
  }
}

test()
  .catch(console.error)
  .finally(() => process.exit(0));
