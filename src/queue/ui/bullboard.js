// bullboard.js
import { ExpressAdapter } from "@bull-board/express";
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { notificationQueue,emailQueue } from "../allQueues.js";

export const setupBullBoard = app => {
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath("/admin/queues");

  createBullBoard({
    queues: [new BullMQAdapter(notificationQueue),new BullMQAdapter(emailQueue)],
    serverAdapter
  });

  app.use("/admin/queues", serverAdapter.getRouter());
};
