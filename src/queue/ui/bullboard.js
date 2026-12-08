// bullboard.js
import { ExpressAdapter } from "@bull-board/express";
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { notificationQueue,emailQueue } from "../allQueues.js";
import { requireAdmin } from "../../middleware/adminAccess.js";

export const setupBullBoard = app => {
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath("/admin/queues");

  createBullBoard({
    queues: [new BullMQAdapter(notificationQueue),new BullMQAdapter(emailQueue)],
    serverAdapter
  });

  // Bull Board can retry, promote and delete jobs and shows job payloads
  // (email addresses, notification bodies), so it is ADMIN only.
  app.use("/admin/queues", requireAdmin, serverAdapter.getRouter());
};
